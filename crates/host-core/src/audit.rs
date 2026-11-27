use regex::Regex;
use serde_json::Value;
use std::sync::OnceLock;

struct RedactionPatterns {
    bearer: Regex,
    api_keys: Regex,
    kv_secrets: Regex,
    url_creds: Regex,
}

fn patterns() -> &'static RedactionPatterns {
    static PATTERNS: OnceLock<RedactionPatterns> = OnceLock::new();
    PATTERNS.get_or_init(|| RedactionPatterns {
        bearer: Regex::new(r"(?i)\b(Bearer\s+)[A-Za-z0-9._~+/-]{8,}=*").expect("bearer regex"),
        api_keys: Regex::new(r"\b(?:AIza[0-9A-Za-z_-]{16,}|sk-[0-9A-Za-z_-]{16,}|gh[pousr]_[0-9A-Za-z]{20,}|AKIA[0-9A-Z]{16})\b")
            .expect("api key regex"),
        kv_secrets: Regex::new(
            r#"(?i)\b(password|passwd|secret|secret_access_key|secretAccessKey|api_key|apiKey|access_token|refresh_token|auth_token|passphrase|token)(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}\]]+)"#,
        )
        .expect("kv secret regex"),
        url_creds: Regex::new(r"([a-zA-Z][a-zA-Z0-9+.-]*://[^/\s:@]+):([^/\s@]+)@")
            .expect("url creds regex"),
    })
}

/// Automatically scrubs Bearer tokens, API keys, URL passwords, and secret key=value pairs from text.
pub fn redact_sensitive_text(input: &str) -> String {
    let p = patterns();
    let step1 = p.bearer.replace_all(input, "${1}[REDACTED]");
    let step2 = p.api_keys.replace_all(&step1, "[REDACTED_KEY]");
    let step3 = p.url_creds.replace_all(&step2, "${1}:***@");
    let step4 = p.kv_secrets.replace_all(&step3, "${1}${2}[REDACTED]");
    step4.into_owned()
}

fn is_sensitive_json_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    lower.contains("password")
        || lower.contains("passwd")
        || lower.contains("secret")
        || lower.contains("apikey")
        || lower.contains("api_key")
        || lower.contains("token")
        || lower.contains("passphrase")
        || lower == "authorization"
        || lower == "cookie"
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
}
