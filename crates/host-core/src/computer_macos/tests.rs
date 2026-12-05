use super::*;
use crate::computer_native::{VK_LWIN_CODE, VK_RETURN_CODE, VK_SHIFT_CODE};

#[test]
fn retina_coordinate_mapper_converts_and_clamps_safely() {
    // Retina 2x display: logical 1512x982 at origin (0, 0) -> physical 3024x1964
    let mapper = MacOsCoordinateMapper::new(0.0, 0.0, 1512.0, 982.0, 2.0);
    assert_eq!(mapper.physical_to_logical(0, 0), (0.0, 0.0));
    assert_eq!(mapper.physical_to_logical(1000, 500), (500.0, 250.0));
    assert_eq!(mapper.logical_to_physical(500.0, 250.0), (1000, 500));

    // Out-of-bounds physical coordinates clamp cleanly into logical bounds
    assert_eq!(mapper.physical_to_logical(-200, -100), (0.0, 0.0));
    assert_eq!(mapper.physical_to_logical(9999, 9999), (1511.0, 981.0));

    // Multi-monitor negative origin (external display to the left at x=-1920)
    let multi = MacOsCoordinateMapper::new(-1920.0, 0.0, 3432.0, 1080.0, 2.0);
    assert_eq!(multi.physical_to_logical(-3840, 200), (-1920.0, 100.0));
    let rect = multi.logical_rect_to_physical(-100.0, 50.0, 400.0, 300.0);
    assert_eq!(
        rect,
        ComputerRect {
            left: -200,
            top: 100,
            width: 800,
            height: 600,
        }
    );
}

#[test]
fn ax_role_normalization_and_interactivity_align_with_uia() {
    assert_eq!(normalize_ax_role("AXButton"), "Button");
    assert_eq!(normalize_ax_role("AXTextField"), "Edit");
    assert_eq!(normalize_ax_role("AXTextArea"), "Document");
    assert_eq!(normalize_ax_role("AXLink"), "Hyperlink");
    assert_eq!(normalize_ax_role("AXCheckBox"), "CheckBox");
    assert_eq!(normalize_ax_role("AXPopUpButton"), "ComboBox");
    assert_eq!(normalize_ax_role("AXMenuItem"), "MenuItem");
    assert_eq!(normalize_ax_role("AXTab"), "TabItem");
    assert_eq!(normalize_ax_role("AXUnknownCustomRole"), "Control");

    assert!(is_ax_interactive_role("AXButton"));
    assert!(is_ax_interactive_role("AXTextField"));
    assert!(is_ax_interactive_role("AXPopUpButton"));
    assert!(!is_ax_interactive_role("AXStaticText"));
    assert!(!is_ax_interactive_role("AXGroup"));
}

#[test]
fn macos_keycode_and_modifier_mapping_covers_standard_keys() {
    assert_eq!(map_key_name_to_macos_keycode("Enter"), Some((0x24, 0)));
    assert_eq!(map_key_name_to_macos_keycode("Tab"), Some((0x30, 0)));
    assert_eq!(map_key_name_to_macos_keycode("Left"), Some((0x7B, 0)));
    assert_eq!(map_key_name_to_macos_keycode("Right"), Some((0x7C, 0)));
    assert_eq!(map_key_name_to_macos_keycode("Up"), Some((0x7E, 0)));
    assert_eq!(map_key_name_to_macos_keycode("Down"), Some((0x7D, 0)));
    assert_eq!(map_key_name_to_macos_keycode("F1"), Some((0x7A, 0)));
    assert_eq!(map_key_name_to_macos_keycode("F12"), Some((0x6F, 0)));
    assert_eq!(
        map_key_name_to_macos_keycode("Cmd"),
        Some((0x37, CG_EVENT_FLAG_COMMAND))
    );
    assert_eq!(
        map_key_name_to_macos_keycode("Option"),
        Some((0x3A, CG_EVENT_FLAG_ALTERNATE))
    );
    assert_eq!(
        map_key_name_to_macos_keycode("Ctrl"),
        Some((0x3B, CG_EVENT_FLAG_CONTROL))
    );
    assert_eq!(
        map_key_name_to_macos_keycode("Shift"),
        Some((0x38, CG_EVENT_FLAG_SHIFT))
    );
    assert_eq!(map_key_name_to_macos_keycode("a"), Some((0x00, 0)));
    assert_eq!(map_key_name_to_macos_keycode("UnknownKey"), None);

    let flags = win32_modifiers_to_cg_flags(&[VK_LWIN_CODE, VK_SHIFT_CODE]);
    assert_eq!(flags, CG_EVENT_FLAG_COMMAND | CG_EVENT_FLAG_SHIFT);
    assert_eq!(win32_vk_to_macos_keycode(VK_RETURN_CODE), Some(0x24));
    assert_eq!(win32_vk_to_macos_keycode('C' as u16), Some(0x08));
}

#[test]
fn parse_macos_window_owner_normalizes_app_and_bundle_id() {
    assert_eq!(parse_macos_window_owner("1Password.app", None), "1Password");
    assert_eq!(
        parse_macos_window_owner("  System Settings  ", None),
        "System Settings"
    );
    assert_eq!(
        parse_macos_window_owner("", Some("com.apple.SecurityAgent")),
        "SecurityAgent"
    );
    // Non-English localized owner name must still resolve to hard-blocked Bundle ID
    assert_eq!(
        parse_macos_window_owner("系统设置", Some("com.apple.systempreferences")),
        "com.apple.systempreferences"
    );
    assert_eq!(
        parse_macos_window_owner("密码", Some("com.apple.passwords")),
        "com.apple.passwords"
    );
    assert_eq!(parse_macos_window_owner("", None), "");
}

#[test]
fn chunk_utf16_preserving_surrogates_never_splits_emoji_pairs() {
    // Empty input
    assert!(chunk_utf16_preserving_surrogates("", 20).is_empty());

    // 19 ASCII units + 1 Emoji (2 UTF-16 code units) with max_units = 20
    // Naive .chunks(20) would split the surrogate pair at index 20!
    let boundary = format!("{}🚀abc", "a".repeat(19));
    let chunks = chunk_utf16_preserving_surrogates(&boundary, 20);
    assert_eq!(chunks.len(), 2);
    assert_eq!(chunks[0].len(), 19);
    assert_eq!(chunks[1].len(), 5); // 2 (🚀) + 3 ("abc")
    for chunk in &chunks {
        assert!(
            String::from_utf16(chunk).is_ok(),
            "chunk must be valid UTF-16 without unpaired surrogates: {chunk:?}"
        );
    }
    let reconstructed: String = chunks
        .iter()
        .map(|c| String::from_utf16(c).unwrap())
        .collect();
    assert_eq!(reconstructed, boundary);

    // Pure non-BMP Emoji string with odd max_units = 3 (each emoji is 2 UTF-16 units)
    let emojis = "😀🎉🔥🚀🌟";
    let emoji_chunks = chunk_utf16_preserving_surrogates(emojis, 3);
    assert_eq!(emoji_chunks.len(), 5);
    for chunk in &emoji_chunks {
        assert_eq!(chunk.len(), 2);
        assert!(String::from_utf16(chunk).is_ok());
    }

    // Mixed CJK + Emoji + ASCII roundtrip
    let mixed = "你好世界🌍Hello🚀Rust";
    let mixed_chunks = chunk_utf16_preserving_surrogates(mixed, 4);
    let roundtrip: String = mixed_chunks
        .iter()
        .map(|c| String::from_utf16(c).expect("valid utf-16"))
        .collect();
    assert_eq!(roundtrip, mixed);
}
