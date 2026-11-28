use regex::Regex;
use serde_json::Value;
use std::sync::OnceLock;

struct RedactionPatterns {
    pem_private_key: Regex,
    bearer: Regex,
    auth_header: Regex,
    cookie_header: Regex,
    kv_secrets: Regex,
    api_keys: Regex,
    jwt: Regex,
    url_creds: Regex,
    url_single_token: Regex,
}

fn patterns() -> &'static RedactionPatterns {
    static PATTERNS: OnceLock<RedactionPatterns> = OnceLock::new();
    PATTERNS.get_or_init(|| RedactionPatterns {
        pem_private_key: Regex::new(
            r"(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----.*?-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----",
        )
        .expect("pem private key regex"),
        bearer: Regex::new(r"(?i)\b(Bearer\s+)[A-Za-z0-9._~+/-]{8,}=*").expect("bearer regex"),
        auth_header: Regex::new(
            r"(?i)\b((?:Proxy-)?Authorization\s*:\s*(?:Basic|Bearer|Digest|Token)\s+)[A-Za-z0-9._~+/=-]{4,}",
        )
        .expect("auth header regex"),
        cookie_header: Regex::new(r"(?i)\b((?:Set-)?Cookie\s*:\s*)[^\r\n]+")
            .expect("cookie header regex"),
        kv_secrets: Regex::new(
            r#"(?i)\b([A-Za-z0-9_-]*(?:password|passwd|secret(?:_access_key|accesskey)?|api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|private[_-]?key|passphrase|credential)|x-api-key|token)(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}\]]+)"#,
        )
        .expect("kv secret regex"),
        api_keys: Regex::new(
            r"\b(?:AIza[0-9A-Za-z_-]{16,}|ya29\.[0-9A-Za-z._-]{16,}|sk-[0-9A-Za-z_-]{16,}|gh[pousr]_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z-]{10,})\b",
        )
        .expect("api key regex"),
        jwt: Regex::new(r"\beyJ[A-Za-z0-9_-]{6,}\.eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b")
            .expect("jwt regex"),
        url_creds: Regex::new(r"([a-zA-Z][a-zA-Z0-9+.-]*://[^/\s:@?#\\]+):([^/\s@?#\\]+)@")
            .expect("url creds regex"),
        url_single_token: Regex::new(r"([a-zA-Z][a-zA-Z0-9+.-]*://)([^/\s:@?#\\]+)@")
            .expect("url single token regex"),
    })
}

/// Automatically scrubs private keys, auth headers, cookies, API keys, JWTs, URL credentials, and secret key=value pairs from text.
pub fn redact_sensitive_text(input: &str) -> String {
    let p = patterns();
    let step1 = p.pem_private_key.replace_all(input, "[REDACTED_PRIVATE_KEY]");
    let step2 = p.bearer.replace_all(&step1, "${1}[REDACTED]");
    let step3 = p.auth_header.replace_all(&step2, "${1}[REDACTED]");
    let step4 = p.cookie_header.replace_all(&step3, "${1}[REDACTED]");
    let step5 = p.kv_secrets.replace_all(&step4, "${1}${2}[REDACTED]");
    let step6 = p.api_keys.replace_all(&step5, "[REDACTED_KEY]");
    let step7 = p.jwt.replace_all(&step6, "[REDACTED_JWT]");
    let step8 = p.url_creds.replace_all(&step7, "${1}:***@");
    let step9 = p.url_single_token.replace_all(&step8, "${1}***@");
    step9.into_owned()
}

fn is_sensitive_json_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    lower.contains("password")
        || lower.contains("passwd")
        || lower.contains("secret")
        || lower.contains("apikey")
        || lower.contains("api_key")
        || lower.contains("api-key")
        || lower.contains("token")
        || lower.contains("passphrase")
        || lower.contains("authorization")
        || lower.contains("cookie")
        || lower.contains("private_key")
        || lower.contains("private-key")
        || lower.contains("privatekey")
        || lower.contains("credential")
}

/// Recursively redacts sensitive field values and inline secrets inside a JSON structure.
pub fn redact_json_value(value: &Value) -> Value {
    match value {
        Value::String(s) => Value::String(redact_sensitive_text(s)),
        Value::Array(items) => Value::Array(items.iter().map(redact_json_value).collect()),
        Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (k, v) in map {
                if is_sensitive_json_key(k) {
                    out.insert(k.clone(), Value::String("[REDACTED]".to_string()));
                } else {
                    out.insert(k.clone(), redact_json_value(v));
                }
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn redacts_bearer_api_keys_url_passwords_and_kv_secrets() {
        let raw = "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig key=AIzaSyA1234567890abcdef123456 proxy=http://bob:hunter2@127.0.0.1:7897 sk-live1234567890abcdef password=mysecret";
        let scrubbed = redact_sensitive_text(raw);
        assert!(!scrubbed.contains("eyJhbGci"));
        assert!(!scrubbed.contains("AIzaSyA1234567890abcdef123456"));
        assert!(!scrubbed.contains("hunter2"));
        assert!(!scrubbed.contains("sk-live1234567890abcdef"));
        assert!(!scrubbed.contains("mysecret"));
        assert!(scrubbed.contains("Bearer [REDACTED]"));
        assert!(scrubbed.contains("http://bob:***@127.0.0.1:7897"));
        assert!(scrubbed.contains("password=[REDACTED]"));
    }

    #[test]
    fn redacts_nested_json_keys_and_values() {
        let val = json!({
            "endpoint": "https://user:topsecret@s3.example.com",
            "secretAccessKey": "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            "nested": {
                "note": "using key AIzaSyA1234567890abcdef123456",
                "apiKey": "plain-api-key"
            }
        });
        let red = redact_json_value(&val);
        assert_eq!(red["secretAccessKey"], "[REDACTED]");
        assert_eq!(red["nested"]["apiKey"], "[REDACTED]");
        assert_eq!(red["endpoint"], "https://user:***@s3.example.com");
        assert!(!red["nested"]["note"].as_str().unwrap().contains("AIzaSy"));
    }

    #[test]
    fn redacts_extended_secrets_headers_pem_jwt_and_single_token_urls() {
        let pem = "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAA=\n-----END OPENSSH PRIVATE KEY-----";
        let jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
        let raw = format!(
            "pem={pem}\n\
             Authorization: Basic dXNlcjpwYXNz\n\
             Proxy-Authorization: Basic cHJveHk6c2VjcmV0\n\
             Cookie: session_id=abc123; theme=dark\n\
             Set-Cookie: sid=xyz789; HttpOnly\n\
             client_secret=s3cr3tval stripe_api_key=rk_test_123 x-api-key: xkey999 api-key=akey888 private_key=pkval777\n\
             oauth=ya29.a0AfH6SMB1234567890abcdef aws=ASIA1234567890ABCDEF gh=github_pat_11ABCDEF1234567890_xyz slack=xoxb-1234567890-abcdef\n\
             jwt={jwt}\n\
             repo=https://ghp_1234567890abcdefghij@github.com/org/repo\n\
             pkg=https://singletokenvalue@registry.example.com/pkg"
        );
        let scrubbed = redact_sensitive_text(&raw);

        for secret in [
            "b3BlbnNzaC1rZXktdjEAAAA=",
            "dXNlcjpwYXNz",
            "cHJveHk6c2VjcmV0",
            "abc123",
            "xyz789",
            "s3cr3tval",
            "rk_test_123",
            "xkey999",
            "akey888",
            "pkval777",
            "ya29.a0AfH6SMB1234567890abcdef",
            "ASIA1234567890ABCDEF",
            "github_pat_11ABCDEF1234567890_xyz",
            "xoxb-1234567890-abcdef",
            "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
            "singletokenvalue",
        ] {
            assert!(
                !scrubbed.contains(secret),
                "expected secret '{secret}' to be redacted in:\n{scrubbed}"
            );
        }
        assert!(scrubbed.contains("[REDACTED_PRIVATE_KEY]"));
        assert!(scrubbed.contains("Authorization: Basic [REDACTED]"));
        assert!(scrubbed.contains("Proxy-Authorization: Basic [REDACTED]"));
        assert!(scrubbed.contains("Cookie: [REDACTED]"));
        assert!(scrubbed.contains("Set-Cookie: [REDACTED]"));
        assert!(scrubbed.contains("https://***@registry.example.com/pkg"));
        assert!(scrubbed.contains("[REDACTED_JWT]"));

        // Extended JSON keys
        let val = json!({
            "x-api-key": "k1",
            "api-key": "k2",
            "Set-Cookie": "sid=1",
            "Proxy-Authorization": "Basic abc",
            "private_key": "pk1",
            "privateKey": "pk2",
            "awsCredential": "cred1",
            "safe": "hello"
        });
        let red = redact_json_value(&val);
        for key in [
            "x-api-key",
            "api-key",
            "Set-Cookie",
            "Proxy-Authorization",
            "private_key",
            "privateKey",
            "awsCredential",
        ] {
            assert_eq!(red[key], "[REDACTED]", "expected JSON key '{key}' to be redacted");
        }
        assert_eq!(red["safe"], "hello");
    }
}
