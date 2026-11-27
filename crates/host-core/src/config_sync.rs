use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use anyhow::{anyhow, bail, Context, Result};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chrono::Utc;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const VAULT_VERSION: u32 = 1;
const MIN_PASSPHRASE_LEN: usize = 6;
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const KEY_LEN: usize = 32;

// OWASP-aligned Argon2id defaults (19 MiB / 2 iterations / 1 lane — strong & responsive on desktop)
const DEFAULT_M_COST_KIB: u32 = 19 * 1024;
const DEFAULT_T_COST: u32 = 2;
const DEFAULT_P_COST: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultKdfParams {
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultEnvelope {
    pub version: u32,
    pub kdf: String,
    pub kdf_params: VaultKdfParams,
    pub salt: String,
    pub nonce: String,
    pub ciphertext: String,
    pub created_at: i64,
    pub app_version: String,
}

fn derive_key_argon2id(passphrase: &str, salt: &[u8], kdf_params: &VaultKdfParams) -> Result<[u8; KEY_LEN]> {
    if kdf_params.memory_kib < 4096 || kdf_params.memory_kib > 262_144 {
        bail!("Unsupported Argon2id memory parameter: {} KiB", kdf_params.memory_kib);
    }
    if kdf_params.iterations < 1 || kdf_params.iterations > 16 {
        bail!("Unsupported Argon2id iterations parameter: {}", kdf_params.iterations);
    }
    if kdf_params.parallelism < 1 || kdf_params.parallelism > 8 {
        bail!("Unsupported Argon2id parallelism parameter: {}", kdf_params.parallelism);
    }
    let params = Params::new(
        kdf_params.memory_kib,
        kdf_params.iterations,
        kdf_params.parallelism,
        Some(KEY_LEN),
    )
    .map_err(|e| anyhow!("Invalid Argon2id parameters: {e}"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; KEY_LEN];
    argon2
        .hash_password_into(passphrase.as_bytes(), salt, &mut key)
        .map_err(|e| anyhow!("Argon2id key derivation failed: {e}"))?;
    Ok(key)
}

/// Encrypts a JSON configuration snapshot into a versioned `.agyvault` envelope using Argon2id + AES-256-GCM.
pub fn encrypt_vault(payload: &Value, passphrase: &str, app_version: &str) -> Result<VaultEnvelope> {
    if passphrase.chars().count() < MIN_PASSPHRASE_LEN {
        bail!("Vault passphrase must be at least {MIN_PASSPHRASE_LEN} characters long.");
    }

    let plaintext = serde_json::to_vec(payload).context("serialize vault payload")?;
    let mut salt = [0u8; SALT_LEN];
    let mut nonce_bytes = [0u8; NONCE_LEN];
    let mut rng = rand::thread_rng();
    rng.fill_bytes(&mut salt);
    rng.fill_bytes(&mut nonce_bytes);

    let kdf_params = VaultKdfParams {
        memory_kib: DEFAULT_M_COST_KIB,
        iterations: DEFAULT_T_COST,
        parallelism: DEFAULT_P_COST,
    };
    let key = derive_key_argon2id(passphrase, &salt, &kdf_params)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| anyhow!("AES-256-GCM init: {e}"))?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_ref())
        .map_err(|_| anyhow!("AES-256-GCM encryption failed"))?;

    Ok(VaultEnvelope {
        version: VAULT_VERSION,
        kdf: "argon2id".to_string(),
        kdf_params,
        salt: B64.encode(salt),
        nonce: B64.encode(nonce_bytes),
        ciphertext: B64.encode(ciphertext),
        created_at: Utc::now().timestamp_millis(),
        app_version: app_version.to_string(),
    })
}

/// Decrypts and authenticates an `.agyvault` envelope. Any wrong passphrase or 1-byte tamper fails cleanly.
pub fn decrypt_vault(envelope: &VaultEnvelope, passphrase: &str) -> Result<Value> {
    if envelope.version != VAULT_VERSION {
        bail!("Unsupported vault version: {}", envelope.version);
    }
    if envelope.kdf != "argon2id" {
        bail!("Unsupported vault KDF: {}", envelope.kdf);
    }
    if passphrase.is_empty() {
        bail!("Vault passphrase is required.");
    }

    let salt = B64
        .decode(envelope.salt.trim())
        .context("invalid base64 salt in vault envelope")?;
    if salt.len() < 8 || salt.len() > 64 {
        bail!("Invalid vault salt length: {}", salt.len());
    }

    let nonce_bytes = B64
        .decode(envelope.nonce.trim())
        .context("invalid base64 nonce in vault envelope")?;
    if nonce_bytes.len() != NONCE_LEN {
        bail!("Invalid vault nonce length: expected {NONCE_LEN}, got {}", nonce_bytes.len());
    }

    let ciphertext = B64
        .decode(envelope.ciphertext.trim())
        .context("invalid base64 ciphertext in vault envelope")?;
    if ciphertext.len() < 16 {
        bail!("Vault ciphertext is truncated or corrupt.");
    }

    let key = derive_key_argon2id(passphrase, &salt, &envelope.kdf_params)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| anyhow!("AES-256-GCM init: {e}"))?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let plaintext = cipher
        .decrypt(nonce, ciphertext.as_ref())
        .map_err(|_| anyhow!("Vault decryption failed: wrong passphrase or tampered archive."))?;

    let value: Value = serde_json::from_slice(&plaintext)
        .context("decrypted vault payload is not valid JSON")?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn encrypt_decrypt_roundtrip_and_tamper_detection() {
        let payload = json!({
            "appConfig": { "theme": "dark", "locale": "zh-CN" },
            "mcpServers": [{ "name": "fs", "transport": "stdio" }],
            "customModes": [{ "slug": "audit", "name": "Audit" }]
        });

        // Short passphrase rejected
        assert!(encrypt_vault(&payload, "123", "0.1.0").is_err());

        let env = encrypt_vault(&payload, "correct-horse-battery-staple", "0.1.0")
            .expect("encrypt vault");
        assert_eq!(env.version, 1);
        assert_eq!(env.kdf, "argon2id");

        // Roundtrip succeeds
        let decrypted =
            decrypt_vault(&env, "correct-horse-battery-staple").expect("decrypt vault");
        assert_eq!(decrypted, payload);

        // Wrong passphrase rejected
        assert!(decrypt_vault(&env, "wrong-passphrase").is_err());

        // 1-byte ciphertext tamper rejected
        let mut ct = B64.decode(&env.ciphertext).unwrap();
        ct[0] ^= 0x01;
        let mut tampered_ct = env.clone();
        tampered_ct.ciphertext = B64.encode(ct);
        assert!(decrypt_vault(&tampered_ct, "correct-horse-battery-staple").is_err());

        // 1-byte nonce tamper rejected
        let mut nc = B64.decode(&env.nonce).unwrap();
        nc[0] ^= 0x80;
        let mut tampered_nonce = env.clone();
        tampered_nonce.nonce = B64.encode(nc);
        assert!(decrypt_vault(&tampered_nonce, "correct-horse-battery-staple").is_err());
    }
}
