use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyValidationResult {
    pub ok: bool,
    pub normalized_url: String,
    pub masked_url: String,
    pub bypass: String,
    pub error: Option<String>,
}

const ALLOWED_SCHEMES: &[&str] = &["http", "https", "socks5", "socks5h"];

/// Normalizes a comma/semicolon/whitespace separated proxy bypass list.
pub fn normalize_bypass_list(raw: &str) -> String {
    let mut seen = Vec::new();
    for token in raw.split(|c: char| c == ',' || c == ';' || c.is_whitespace()) {
        let cleaned: String = token
            .trim()
            .chars()
            .filter(|c| !c.is_control())
            .collect();
        if cleaned.is_empty() {
            continue;
        }
        let lower = cleaned.to_ascii_lowercase();
        if !seen.iter().any(|s: &String| s.eq_ignore_ascii_case(&lower)) {
            seen.push(cleaned);
        }
    }
    seen.join(",")
}

/// Masks credentials embedded in a proxy URL (`scheme://user:pass@host:port` -> `scheme://user:***@host:port`).
pub fn mask_proxy_credentials(url: &str) -> String {
    let trimmed = url.trim();
    let Some(scheme_idx) = trimmed.find("://") else {
        return trimmed.to_string();
    };
    let scheme_end = scheme_idx + 3;
    let rest = &trimmed[scheme_end..];
    let authority_end = rest.find(['/', '?', '#', '\\']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    let suffix = &rest[authority_end..];

    let Some(at_pos) = authority.rfind('@') else {
        return trimmed.to_string();
    };
    let userinfo = &authority[..at_pos];
    let hostport = &authority[at_pos + 1..];
    let masked_userinfo = if let Some(colon) = userinfo.find(':') {
        format!("{}:***", &userinfo[..colon])
    } else {
        "***".to_string()
    };
    format!(
        "{}{}{}{}{}",
        &trimmed[..scheme_end],
        masked_userinfo,
        "@",
        hostport,
        suffix
    )
}

fn is_valid_hostname(host: &str) -> bool {
    if host.is_empty() || host.len() > 253 {
        return false;
    }
    if host.parse::<std::net::Ipv4Addr>().is_ok() {
        return true;
    }
    if host.starts_with('.') || host.ends_with('.') {
        return false;
    }
    host.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    })
}

/// Validates and normalizes a custom proxy URL (`http://`, `https://`, `socks5://`, `socks5h://`).
pub fn validate_proxy_config(mode: &str, raw_url: &str, raw_bypass: &str) -> ProxyValidationResult {
    let bypass = normalize_bypass_list(raw_bypass);
    let mode_trimmed = mode.trim().to_ascii_lowercase();
    if mode_trimmed == "system" || mode_trimmed == "direct" {
        return ProxyValidationResult {
            ok: true,
            normalized_url: String::new(),
            masked_url: String::new(),
            bypass,
            error: None,
        };
    }
    if mode_trimmed != "custom" {
        return ProxyValidationResult {
            ok: false,
            normalized_url: String::new(),
            masked_url: String::new(),
            bypass,
            error: Some(format!("Unsupported proxy mode: '{mode}'")),
        };
    }

    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return ProxyValidationResult {
            ok: false,
            normalized_url: String::new(),
            masked_url: String::new(),
            bypass,
            error: Some("Proxy URL is required when custom proxy mode is enabled.".to_string()),
        };
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return ProxyValidationResult {
            ok: false,
            normalized_url: String::new(),
            masked_url: String::new(),
            bypass,
            error: Some("Proxy URL cannot contain whitespace or control characters.".to_string()),
        };
    }

    let Some(scheme_idx) = trimmed.find("://") else {
        return ProxyValidationResult {
            ok: false,
            normalized_url: String::new(),
            masked_url: String::new(),
            bypass,
            error: Some(
                "Proxy URL must include a scheme (http://, https://, socks5://, or socks5h://)."
                    .to_string(),
            ),
        };
    };

    let scheme = trimmed[..scheme_idx].to_ascii_lowercase();
    if !ALLOWED_SCHEMES.contains(&scheme.as_str()) {
        return ProxyValidationResult {
            ok: false,
            normalized_url: String::new(),
            masked_url: String::new(),
            bypass,
            error: Some(format!(
                "Unsupported proxy protocol '{scheme}://'. Allowed: http, https, socks5, socks5h."
            )),
        };
    }

    let rest = &trimmed[scheme_idx + 3..];
    let authority_end = rest.find(['/', '?', '#', '\\']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    let suffix = &rest[authority_end..];
    if !suffix.is_empty() && suffix != "/" {
        return ProxyValidationResult {
            ok: false,
            normalized_url: String::new(),
            masked_url: String::new(),
            bypass,
            error: Some(
                "Proxy URL cannot contain a path, query, fragment, or backslash.".to_string(),
            ),
        };
    }

    let hostport = match authority.rfind('@') {
        Some(at_idx) => &authority[at_idx + 1..],
        None => authority,
    };

    if hostport.is_empty() {
        return ProxyValidationResult {
            ok: false,
            normalized_url: String::new(),
            masked_url: String::new(),
            bypass,
            error: Some("Proxy URL must specify a host.".to_string()),
        };
    }

    // Parse IPv6 [::1]:port or host:port
    let is_ipv6 = hostport.starts_with('[');
    let (host, port_opt) = if is_ipv6 {
        let Some(close_bracket) = hostport.find(']') else {
            return ProxyValidationResult {
                ok: false,
                normalized_url: String::new(),
                masked_url: String::new(),
                bypass,
                error: Some("Malformed IPv6 host in proxy URL.".to_string()),
            };
        };
        let host_part = &hostport[1..close_bracket];
        let after = &hostport[close_bracket + 1..];
        let port = if let Some(stripped) = after.strip_prefix(':') {
            Some(stripped)
        } else if after.is_empty() {
            None
        } else {
            return ProxyValidationResult {
                ok: false,
                normalized_url: String::new(),
                masked_url: String::new(),
                bypass,
                error: Some("Invalid characters after IPv6 host in proxy URL.".to_string()),
            };
        };
        (host_part, port)
    } else if let Some(colon) = hostport.rfind(':') {
        (&hostport[..colon], Some(&hostport[colon + 1..]))
    } else {
        (hostport, None)
    };

    let host_valid = if is_ipv6 {
        host.parse::<std::net::Ipv6Addr>().is_ok()
    } else {
        is_valid_hostname(host)
    };
    if !host_valid {
        return ProxyValidationResult {
            ok: false,
            normalized_url: String::new(),
            masked_url: String::new(),
            bypass,
            error: Some("Invalid host in proxy URL.".to_string()),
        };
    }

    if let Some(port_str) = port_opt {
        match port_str.parse::<u16>() {
            Ok(p) if p > 0 => {}
            _ => {
                return ProxyValidationResult {
                    ok: false,
                    normalized_url: String::new(),
                    masked_url: String::new(),
                    bypass,
                    error: Some(format!("Invalid proxy port '{port_str}'. Must be 1–65535.")),
                };
            }
        }
    }

    let normalized_url = format!("{scheme}://{}", &trimmed[scheme_idx + 3..]);
    let masked_url = mask_proxy_credentials(&normalized_url);

    ProxyValidationResult {
        ok: true,
        normalized_url,
        masked_url,
        bypass,
        error: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_allowed_proxy_schemes_and_masks_credentials() {
        let ok_http = validate_proxy_config(
            "custom",
            "HTTP://alice:s3cr3t@127.0.0.1:7897",
            "localhost; 127.0.0.1, ::1, localhost",
        );
        assert!(ok_http.ok);
        assert_eq!(ok_http.normalized_url, "http://alice:s3cr3t@127.0.0.1:7897");
        assert_eq!(ok_http.masked_url, "http://alice:***@127.0.0.1:7897");
        assert_eq!(ok_http.bypass, "localhost,127.0.0.1,::1");

        let ok_socks = validate_proxy_config("custom", "socks5h://[::1]:1080", "");
        assert!(ok_socks.ok);
        assert_eq!(ok_socks.normalized_url, "socks5h://[::1]:1080");
    }

    #[test]
    fn rejects_invalid_schemes_ports_and_control_characters() {
        assert!(!validate_proxy_config("custom", "ftp://127.0.0.1:21", "").ok);
        assert!(!validate_proxy_config("custom", "http://127.0.0.1:0", "").ok);
        assert!(!validate_proxy_config("custom", "http://127.0.0.1:99999", "").ok);
        assert!(!validate_proxy_config("custom", "http://127.0.0.1:7897\nX-Inject: 1", "").ok);
        assert!(!validate_proxy_config("custom", "http://127.0.0.1:7897 --bad", "").ok);
        assert!(!validate_proxy_config("custom", "", "").ok);
    }

    #[test]
    fn system_and_direct_modes_succeed_without_url() {
        let direct = validate_proxy_config("direct", "", "localhost, *.internal");
        assert!(direct.ok);
        assert_eq!(direct.bypass, "localhost,*.internal");
    }

    #[test]
    fn rejects_authority_confusion_invalid_hosts_and_masks_authority_only() {
        // Authority confusion / SSRF parser differential payloads must be rejected
        for bad in [
            "http://169.254.169.254:80?@safe.com:8080",
            "http://169.254.169.254:80#@safe.com:8080",
            "http://169.254.169.254:80\\@safe.com:8080",
            "http://127.0.0.1:8080/extra",
            "http://127.0.0.1:8080//",
            "http://127.0.0.1:8080?foo=bar",
            "http://127.0.0.1:8080#frag",
            "http://[not-an-ipv6]:8080",
            "http://[:::1]:8080",
            "http://bad\"host:8080",
            "http://bad'host:8080",
            "http://-leading.example.com:8080",
            "http://double..dot.example:8080",
            "http://bad_host.example:8080",
        ] {
            let res = validate_proxy_config("custom", bad, "");
            assert!(!res.ok, "expected proxy URL '{bad}' to be rejected");
        }

        // Single trailing slash and valid IPv6 / hostnames are accepted
        assert!(validate_proxy_config("custom", "http://127.0.0.1:7897/", "").ok);
        assert!(validate_proxy_config("custom", "http://proxy-1.internal.example:8080", "").ok);
        assert!(validate_proxy_config("custom", "socks5://[2001:db8::1]:1080", "").ok);

        // mask_proxy_credentials must not be confused by '@' in query/fragment
        assert_eq!(
            mask_proxy_credentials("http://example.com:8080?email=user@test.com"),
            "http://example.com:8080?email=user@test.com"
        );
        assert_eq!(
            mask_proxy_credentials("http://alice:s3cr3t@example.com:8080?email=user@test.com"),
            "http://alice:***@example.com:8080?email=user@test.com"
        );
        assert_eq!(
            mask_proxy_credentials("http://example.com:8080#ref@frag"),
            "http://example.com:8080#ref@frag"
        );
    }
}
