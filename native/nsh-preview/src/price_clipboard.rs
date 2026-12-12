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
    if !matches!(
        label.trim(),
        "Item Class" | "物品類別" | "物品種類" | "物品类别" | "物品种类"
    ) || value.trim().is_empty()
        || !lines.any(|line| line.trim() == "--------")
    {
        return None;
    }
    equipment_text(text)
}

#[cfg(test)]
#[path = "price_clipboard/headless.rs"]
pub(crate) mod headless;
