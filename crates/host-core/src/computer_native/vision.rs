//! Cross-platform luminance diff, loading-title detection, and blank-viewport heuristics.

/// Computes mean absolute luma difference (0.0 .. 255.0) between two equal-sized thumbnails.
pub fn compute_luma_frame_diff(prev: &[u8], curr: &[u8]) -> f64 {
    if prev.is_empty() || prev.len() != curr.len() {
        return 255.0;
    }
    let sum: u64 = prev
        .iter()
        .zip(curr.iter())
        .map(|(&a, &b)| a.abs_diff(b) as u64)
        .sum();
    sum as f64 / prev.len() as f64
}

/// Detects transient browser / app loading placeholder titles so `wait_for_settle` does not
/// declare a blank loading page settled prematurely.
/// Covers explicit placeholders (`Untitled`, `Loading...`, `New Tab`, `about:blank`) AND
/// Chromium's bare-URL transition title before HTML `<title>` arrives (e.g.
/// `"github.com/trending?since=daily - Google Chrome"`).
pub fn is_loading_window_title(title: &str) -> bool {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("untitled")
        || lower.starts_with("loading")
        || lower.starts_with("about:blank")
        || lower.starts_with("new tab")
        || lower.starts_with("新标签页")
        || lower.starts_with("正在加载")
        || lower.contains(" - loading")
    {
        return true;
    }

    // Strip common browser window suffixes to inspect the raw tab title.
    let mut core = lower.as_str();
    for suffix in [
        " - google chrome",
        " - microsoft edge",
        " - chromium",
        " - brave",
        " - mozilla firefox",
        " — mozilla firefox",
    ] {
        if let Some(stripped) = core.strip_suffix(suffix) {
            core = stripped.trim();
            break;
        }
    }
    if core.is_empty()
        || core.starts_with("http://")
        || core.starts_with("https://")
        || core == "about:blank"
        || core == "untitled"
        || core == "new tab"
    {
        return true;
    }

    // Bare domain/URL transition title (no whitespace, contains a dot + slash/query or valid TLD)
    if !core.contains(' ') && core.contains('.') {
        let host = core.split(['/', '?', '#']).next().unwrap_or("");
        if let Some((_, tld)) = host.rsplit_once('.') {
            if (2..=10).contains(&tld.len())
                && tld.bytes().all(|b| b.is_ascii_alphabetic())
                && host
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b':')
            {
                return true;
            }
        }
    }

    false
}

/// Detects whether the central content viewport (excluding the top ~18% browser chrome/tabs
/// and bottom ~8% OS taskbar) is still a blank white/dark loading canvas using luminance
/// standard deviation and dominant-tone ratio.
pub fn is_blank_viewport_luma(thumb: &[u8], w: usize, h: usize) -> bool {
    if w < 8 || h < 8 || thumb.len() < w * h {
        return false;
    }
    let y0 = (h * 18) / 100;
    let y1 = ((h * 92) / 100).max(y0 + 1).min(h);
    let x0 = (w * 4) / 100;
    let x1 = ((w * 96) / 100).max(x0 + 1).min(w);

    let mut count = 0usize;
    let mut sum = 0u64;
    let mut sum_sq = 0u64;
    let mut bins = [0u32; 32]; // 8-level quantized luma buckets (0..255 -> 0..31)

    for y in y0..y1 {
        let row = y * w;
        for x in x0..x1 {
            let v = thumb[row + x];
            sum += v as u64;
            sum_sq += (v as u64) * (v as u64);
            bins[(v >> 3) as usize] += 1;
            count += 1;
        }
    }
    if count == 0 {
        return false;
    }

    let mean = sum as f64 / count as f64;
    let variance = (sum_sq as f64 / count as f64 - mean * mean).max(0.0);
    let std_dev = variance.sqrt();

    // Find the dominant 16-level neighborhood (adjacent 2 bins) to handle subtle anti-aliasing.
    let mut max_pair = 0u32;
    for i in 0..31 {
        let pair = bins[i] + bins[i + 1];
        if pair > max_pair {
            max_pair = pair;
        }
    }
    let dominant_ratio = max_pair as f64 / count as f64;

    // Require BOTH low variance AND >95% dominant background tone so wide-margin white-background
    // web pages (e.g. GitHub Trending) are never misclassified as blank loading screens.
    std_dev < 6.5 && dominant_ratio > 0.95
}
