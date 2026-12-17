//! Validation for equipment obtained from the system clipboard.
#[derive(Debug, PartialEq, Eq)]
pub struct CapturedEquipment {
    pub text: String,
    pub localized: bool,
}

pub const MAX_TEXT_BYTES: usize = 100_000;

pub fn equipment_text(text: String) -> Option<CapturedEquipment> {
    if text.len() > MAX_TEXT_BYTES {
        return None;
    }
    let (_, _, localized) = crate::price_check::rarity_header(&text)?;
    let text = if localized {
        text
    } else {
        text.trim_start_matches('\u{feff}').trim().to_owned()
    };
    Some(CapturedEquipment { text, localized })
}

// When the system does not expose the writer, only accept the full game copy format.
pub fn ownerless_equipment(text: String) -> Option<CapturedEquipment> {
    let mut lines = text.trim_start_matches('\u{feff}').trim_start().lines();
    let (label, value) = lines.next()?.split_once([':', '：'])?;
    if !crate::price_check::is_item_class_label(label)
        || value.trim().is_empty()
        || !lines.any(|line| line.trim() == "--------")
    {
        return None;
    }
    equipment_text(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ownerless_spaced_chinese_headers_still_require_class_and_separator() {
        let valid = "物品 类 别: 戒指\n稀 有 度: 一般\n金光戒指\n--------\n物品等级: 80";
        let captured = ownerless_equipment(valid.to_owned()).unwrap();
        assert_eq!(captured.text, valid);
        assert!(captured.localized);
        for invalid in [
            "稀 有 度: 一般\n金光戒指\n--------\n物品等级: 80",
            "物品 类 别: \n稀 有 度: 一般\n金光戒指\n--------\n物品等级: 80",
            "物品 类 别: 戒指\n稀 有 度: 一般\n金光戒指\n物品等级: 80",
        ] {
            assert!(
                ownerless_equipment(invalid.to_owned()).is_none(),
                "{invalid}"
            );
        }
    }
}

#[cfg(test)]
#[path = "price_clipboard/headless.rs"]
pub(crate) mod headless;
