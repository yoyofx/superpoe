//! Narrow bridge to the official form. The page never gets a native callback or a query endpoint.
use crate::market_realm::Realm;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::LazyLock;

pub const MAX_REPLY: usize = 512_000;
const ADAPTER: &str = include_str!(concat!(env!("OUT_DIR"), "/market-filter.js"));
const UI: &str = include_str!(concat!(env!("OUT_DIR"), "/market-ui.json"));

pub struct FilterRequest {
    id: u32,
    realm: Realm,
    pub poll: bool,
    pub search: bool,
    pub script: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    rows: Vec<Row>,
    options: Vec<Choice>,
    total: u32,
    context: Option<StatContext>,
    counts: Option<SectionCounts>,
    active: Option<ActiveCounts>,
    groups: Option<Vec<String>>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ActiveCounts {
    conditions: u16,
    stats: u16,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StatContext {
    category: String,
    rarity: String,
    category_label: Option<String>,
    rarity_label: Option<String>,
    selection_label: Option<String>,
    item: Option<StatItem>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct StatItem {
    #[serde(rename = "type")]
    base: String,
    name: Option<String>,
    unique: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct SectionCounts {
    prefix: u32,
    suffix: u32,
    other: u32,
    unique: u32,
    implicit: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Row {
    kind: String,
    tab: String,
    token: String,
    label: String,
    field: Option<String>,
    stat_id: Option<String>,
    selected_key: Option<String>,
    choices: Option<Vec<Choice>>,
    group_token: Option<String>,
    collapsed: Option<bool>,
    value: Option<String>,
    disabled: Option<bool>,
    range_token: Option<String>,
    min: Option<String>,
    max: Option<String>,
    weight: Option<String>,
    removable: Option<bool>,
    checked: Option<bool>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Choice {
    key: String,
    label: String,
    group: Option<String>,
    description: Option<String>,
    disabled: Option<bool>,
    selected: Option<bool>,
    stat_id: Option<String>,
    rarity: Option<String>,
}

fn valid_stats(ids: &Value) -> bool {
    ids.as_array().is_some_and(|rows| {
        rows.len() <= 2048
            && rows.iter().all(|id| {
                id.as_str().is_some_and(|s| {
                    !s.is_empty() && s.len() <= 160 && !s.chars().any(char::is_control)
                })
            })
    })
}

fn valid_command(command: &Value) -> bool {
    let Some(fields) = command.as_object() else {
        return false;
    };
    let Some(action) = command["action"].as_str() else {
        return false;
    };
    let token = command["token"]
        .as_str()
        .is_some_and(|s| s.starts_with("sp-") && s.len() <= 96);
    let key = command["key"]
        .as_str()
        .is_some_and(|s| !s.is_empty() && s.len() <= 4096);
    match action {
        "open" | "view" | "poll" | "clear" | "search" => fields.len() == 1,
        "options" => {
            fields.len() == 8 + usize::from(fields.contains_key("group"))
                && fields
                    .get("group")
                    .is_none_or(|g| g.as_str().is_some_and(|s| s.len() <= 256))
                && token
                && matches!(
                    command["picker"].as_str(),
                    Some("stats" | "items" | "other")
                )
                && matches!(
                    command["section"].as_str(),
                    Some("all" | "prefix" | "suffix" | "other" | "unique" | "implicit")
                )
                && matches!(
                    command["language"].as_str(),
                    Some("en" | "zh-rCN" | "zh-rTW" | "ko-KR")
                )
                && fields.get("ids").is_some_and(|ids| {
                    ids.is_null() || (command["picker"] == "stats" && valid_stats(ids))
                })
                && command["term"].as_str().is_some_and(|s| s.len() <= 512)
                && command["offset"].as_u64().is_some_and(|n| n <= 100_000)
        }
        "prune" => fields.len() == 2 && valid_stats(&command["statIds"]),
        "stat-group-add" => fields.len() == 2 && key,
        "select" | "deselect" | "stat-group-operator" => fields.len() == 3 && token && key,
        "group-toggle" | "group-remove" | "stat-group-toggle" | "stat-group-remove"
        | "stat-toggle" | "stat-remove" => fields.len() == 2 && token,
        "set-toggle" => fields.len() == 3 && token && command["checked"].is_boolean(),
        "set-select" | "set-text" | "set-weight" => {
            fields.len() == 3
                && token
                && command["value"].as_str().is_some_and(|value| {
                    value.len() <= 512
                        && (action != "set-weight"
                            || value.is_empty()
                            || value.parse::<f64>().is_ok_and(f64::is_finite))
                })
        }
        "set-range" | "stat-group-range" => {
            let range = &command["textRange"];
            let (Some(min), Some(max)) = (range["min"].as_str(), range["max"].as_str()) else {
                return false;
            };
            fields.len() == 3
                && token
                && range.as_object().is_some_and(|obj| obj.len() == 2)
                && [min, max]
                    .iter()
                    .all(|v| v.is_empty() || v.parse::<f64>().is_ok_and(f64::is_finite))
                && (min.is_empty()
                    || max.is_empty()
                    || min.parse::<f64>().ok() <= max.parse::<f64>().ok())
        }
        _ => false,
    }
}

impl FilterRequest {
    pub fn new(args: &Value, realm: Realm, page: &str) -> Option<Self> {
        let id = u32::try_from(args["id"].as_u64()?).ok()?;
        let command = &args["command"];
        let options = command["action"] == "options";
        let limit = if options || command["action"] == "prune" {
            96_000
        } else {
            8192
        };
        if args["realm"] != realm.profile()
            || command.to_string().len() > limit
            || !valid_command(command)
        {
            return None;
        }
        // Only send the relevant public lookup table on explicit picker requests.
        static STATS: LazyLock<String> =
            LazyLock::new(|| embedded_text!("market-stat-labels.json"));
        static ITEMS: LazyLock<String> =
            LazyLock::new(|| embedded_text!("market-item-categories.json"));
        let catalog = match (options, command["picker"].as_str()) {
            (true, Some("stats")) => STATS.as_str(),
            (true, Some("items")) => ITEMS.as_str(),
            (true, Some("other")) => UI,
            _ => "null",
        };
        let script = format!(
            "(async()=>{{\n{ADAPTER}\nreturn marketFilter.execute({},{},{catalog});\n}})()",
            json!(page),
            command
        );
        Some(Self {
            id,
            realm,
            poll: command["action"] == "poll",
            search: command["action"] == "search",
            script,
        })
    }

    pub fn event(&self, reply: Value) -> Option<Value> {
        if reply.to_string().len() > MAX_REPLY {
            return None;
        }
        let snapshot: Snapshot = serde_json::from_value(reply).ok()?;
        if snapshot.rows.len() > 800
            || snapshot.options.len() > 64
            || snapshot.total > 100_000
            || snapshot.groups.as_ref().is_some_and(|groups| {
                groups.len() > 128 || groups.iter().any(|g| g.is_empty() || g.len() > 256)
            })
            || snapshot.counts.as_ref().is_some_and(|c| {
                [c.prefix, c.suffix, c.other, c.unique, c.implicit]
                    .into_iter()
                    .any(|n| n > 100_000)
            })
            || snapshot
                .context
                .as_ref()
                .is_some_and(|c| serde_json::to_vec(c).map_or(true, |bytes| bytes.len() > 8192))
            || snapshot
                .options
                .iter()
                .chain(snapshot.rows.iter().flat_map(|row| row.choices.iter().flatten()))
                .any(|option| {
                    option.key.len() > 4096
                        || option.label.len() > 2048
                        || option.group.as_ref().is_some_and(|group| group.len() > 256)
                        || option
                            .stat_id
                            .as_ref()
                            .is_some_and(|id| id.is_empty() || id.len() > 160)
                        || option.rarity.as_deref().is_some_and(|r| {
                            !matches!(r, "base" | "normal" | "magic" | "rare" | "unique")
                        })
                        || option
                            .description
                            .as_ref()
                            .is_some_and(|description| description.len() > 4096)
                })
            || snapshot.rows.iter().any(|row| {
                !matches!(row.tab.as_str(), "items" | "conditions" | "stats")
                    || !matches!(
                        row.kind.as_str(),
                        "choice"
                            | "select"
                            | "text"
                            | "toggle"
                            | "range"
                            | "group"
                            | "section"
                            | "stat"
                    )
                    || !row.token.starts_with("sp-")
                    || row.token.len() > 96
                    || row
                        .group_token
                        .as_ref()
                        .is_some_and(|t| !t.starts_with("sp-") || t.len() > 96)
                    || row
                        .selected_key
                        .as_ref()
                        .is_some_and(|key| key.is_empty() || key.len() > 4096)
                    || row
                        .stat_id
                        .as_ref()
                        .is_some_and(|id| id.is_empty() || id.len() > 160)
                    || row
                        .choices
                        .as_ref()
                        .is_some_and(|choices| row.kind != "choice" || choices.len() > 8)
                    || row.label.len() > 2048
            })
        {
            return None;
        }
        Some(json!({"realm": self.realm.profile(), "id":self.id, "snapshot":snapshot}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn embedded_picker_catalogs_match_the_generated_json() {
        for (picker, file) in [
            ("stats", "market-stat-labels.json"),
            ("items", "market-item-categories.json"),
        ] {
            let command = json!({"action":"options", "token":"sp-test", "picker":picker,
                "section":"all", "language":"zh-rCN", "ids":null, "term":"", "offset":0});
            let request = FilterRequest::new(
                &json!({"realm":"global", "id":1, "command":command}),
                Realm::Global,
                "https://www.pathofexile.com/trade2",
            )
            .unwrap();
            let catalog =
                std::fs::read_to_string(std::path::Path::new(env!("OUT_DIR")).join(file)).unwrap();
            assert!(request.script.contains(&catalog), "wrong {picker} catalog");
        }
    }

    #[test]
    fn official_filter_bridge_rejects_cross_realm_commands_and_unexpected_page_data() {
        let request = |command, realm| {
            FilterRequest::new(
                &json!({"realm":realm, "id":7, "command":command}),
                Realm::Global,
                "https://www.pathofexile.com/trade2",
            )
        };
        let mut options = json!({"action":"options", "token":"sp-items", "picker":"items",
            "section":"all", "language":"zh-rTW", "ids":null, "term":"實用腰帶", "offset":0});
        let items = request(options.clone(), "global").unwrap();
        assert!(
            request(
                json!({"action":"group-remove","token":"sp-section"}),
                "global"
            )
            .is_some()
        );
        options["group"] = json!("explicit");
        assert!(request(options.clone(), "global").is_some());
        options["group"] = json!("x".repeat(257));
        assert!(request(options.clone(), "global").is_none());
        options["group"] = json!("");
        assert!(
            items
                .script
                .contains(r#"["Utility Belt","万用腰带","實用腰帶""#)
        );
        assert!(items.script.contains(r#"["深渊石板","map.tablet"]"#));
        options["language"] = json!("unknown");
        assert!(request(options, "global").is_none());
        let range =
            json!({"action":"set-range","token":"sp-range-a","textRange":{"min":"0","max":"2.5"}});
        assert!(request(range.clone(), "cn").is_none());
        let read = request(range, "global").unwrap();
        assert!(request(json!({"action":"script","value":"test"}), "global").is_none());
        assert!(
            request(
                json!({"action":"search","url":"https://example.com"}),
                "global"
            )
            .is_none()
        );
        assert!(
            request(
                json!({"action":"set-range","token":"sp-x","textRange":{"min":"4","max":"1"}}),
                "global"
            )
            .is_none()
        );
        assert!(
            read.event(json!({"rows":[],"options":[],"total":0,"extra":true}))
                .is_none()
        );
        let mut filters = json!({"rows":[{"tab":"items","kind":"choice","token":"sp-item",
            "label":"Item","selectedKey":"official-key","groupToken":"sp-group"}],
            "active":{"conditions":1,"stats":2},"options":[],"total":0});
        let mut inline = filters.clone();
        inline["rows"][0]["choices"] = json!([{"key":"online","label":"Online","selected":true}]);
        assert!(read.event(inline.clone()).is_some());
        inline["rows"][0]["choices"][0]["key"] = json!("x".repeat(4097));
        assert!(read.event(inline).is_none());
        assert!(read.event(filters.clone()).is_some());
        filters["rows"][0]["selectedKey"] = json!("x".repeat(4097));
        assert!(read.event(filters).is_none());
        assert!(
            read.event(json!({"rows":[],"options":[{"label":"OK","key":"a"}],"total":1}))
                .is_some()
        );
        assert!(
            read.event(json!({"rows":[],"options":[{"label":"OK","key":"a",
            "description":"Critical damage"}],"total":1}))
                .is_some()
        );
        assert!(
            read.event(json!({"rows":[],"options":[{"label":"OK","key":"a",
            "description":"x".repeat(4097)}],"total":1}))
                .is_none()
        );
    }
}
