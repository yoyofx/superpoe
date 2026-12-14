//! Shared validation for actions from the local passive tree canvas.
use serde_json::Value;

pub const MAX_ACTION_BYTES: usize = 512;

#[derive(Debug, PartialEq, Eq)]
pub enum ActionDisposition {
    Invalid,
    Current,
    Stale,
}

fn valid_node_id(value: &Value) -> bool {
    value.as_str().is_some_and(|id| {
        !id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit())
    })
}

fn valid_allocation_report(value: &Value) -> bool {
    let Some(count) = value["count"].as_u64().filter(|count| *count <= 50_000) else {
        return false;
    };
    value.as_object().is_some_and(|fields| fields.len() == 2)
        && value["nodeIds"]
            .as_array()
            .is_some_and(|ids| ids.len() as u64 == count.min(8) && ids.iter().all(valid_node_id))
}

pub fn check_action(snapshot: &Value, action: &Value) -> ActionDisposition {
    let Some(fields) = action.as_object() else {
        return ActionDisposition::Invalid;
    };
    if !action["sessionId"]
        .as_str()
        .is_some_and(|id| !id.is_empty() && id.len() <= 128)
        || action["revision"].as_u64().is_none()
    {
        return ActionDisposition::Invalid;
    }
    let node = valid_node_id(&action["nodeId"]);
    let valid = match action["type"].as_str() {
        Some("tree.toggle" | "tree.cycleAttribute") => fields.len() == 4 && node,
        Some("tree.allocateWithAttribute") => {
            fields.len() == 5 && node && matches!(action["selection"].as_u64(), Some(1..=3))
        }
        Some("tree.select") => {
            fields.len() == 4 && (node || fields.get("nodeId") == Some(&Value::Null))
        }
        Some("tree.undo" | "tree.redo") => fields.len() == 3,
        Some("tree.zoom") => {
            fields.len() == 4
                && action["zoom"]
                    .as_f64()
                    .is_some_and(|z| (0.01..=0.5).contains(&z))
        }
        Some("tree.viewport") => {
            snapshot["diagnoseViewport"] == true
                && fields.len() == 11
                && ["width", "height", "bufferWidth", "bufferHeight"]
                    .iter()
                    .all(|key| {
                        action[key]
                            .as_f64()
                            .is_some_and(|value| value > 0.0 && value <= 50_000.0)
                    })
                && action["dpr"]
                    .as_f64()
                    .is_some_and(|value| value > 0.0 && value <= 10.0)
                && action["zoom"]
                    .as_f64()
                    .is_some_and(|value| value > 0.0 && value <= 1.0)
                && fields
                    .get("hoveredNode")
                    .is_some_and(|value| value.is_null() || valid_node_id(value))
                && action["pointer"].as_array().is_some_and(|coords| {
                    coords.len() <= 2
                        && coords.iter().all(|coord| {
                            coord.as_f64().is_some_and(|value| value.abs() <= 50_000.0)
                        })
                })
        }
        Some("tree.radiusDrawn") => {
            let preview = &snapshot["jewelRadiusPreview"];
            fields.len() == 7
                && node
                && action["nodeId"] == preview["nodeId"]
                && action["radiusIndex"].as_u64().is_some()
                && action["radiusIndex"] == preview["radiusIndex"]
                && matches!((action["inner"].as_f64(), action["outer"].as_f64()),
                    (Some(inner), Some(outer)) if inner >= 0.0 && outer > inner && outer <= 100_000.0)
        }
        Some("tree.rendered") => {
            let payload_valid = match fields.get("allocation") {
                None => fields.len() == 6,
                Some(value) => {
                    fields.len() == 7
                        && snapshot["diagnoseViewport"] == true
                        && valid_allocation_report(value)
                }
            };
            payload_valid
                && fields.get("socketId") == snapshot.get("selectedNodeId")
                && action["jewelDrawn"].is_boolean()
                && fields.get("projectedAscendancy").is_some_and(|value| {
                    value.is_null()
                        || value
                            .as_str()
                            .is_some_and(|name| !name.is_empty() && name.len() <= 128)
                })
        }
        _ => false,
    };
    if !valid {
        return ActionDisposition::Invalid;
    }
    if action["sessionId"] != snapshot["sessionId"] || action["revision"] != snapshot["revision"] {
        return ActionDisposition::Stale;
    }
    ActionDisposition::Current
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rejects_stale_sessions_and_revisions_before_dispatch() {
        let snapshot = json!({"sessionId":"current", "revision":4});
        let mut command =
            json!({"type":"tree.toggle", "nodeId":"123", "sessionId":"current", "revision":4});
        assert_eq!(
            check_action(&snapshot, &command),
            ActionDisposition::Current
        );
        command["revision"] = json!(3);
        assert_eq!(check_action(&snapshot, &command), ActionDisposition::Stale);
        command["sessionId"] = json!("previous");
        command["revision"] = json!(4);
        assert_eq!(check_action(&snapshot, &command), ActionDisposition::Stale);
        command["nodeId"] = json!("/file");
        assert_eq!(
            check_action(&snapshot, &command),
            ActionDisposition::Invalid
        );
    }

    #[test]
    fn tree_toolbar_validates_zoom_and_redo() {
        let snapshot = json!({"sessionId":"current", "revision":4});
        let mut message =
            json!({"type":"tree.zoom", "sessionId":"current", "revision":4, "zoom":0.2});
        assert_eq!(
            check_action(&snapshot, &message),
            ActionDisposition::Current
        );
        for zoom in [json!(0), json!(0.51), json!("0.2")] {
            message["zoom"] = zoom;
            assert_eq!(
                check_action(&snapshot, &message),
                ActionDisposition::Invalid
            );
        }
        message["type"] = json!("tree.redo");
        assert_eq!(
            check_action(&snapshot, &message),
            ActionDisposition::Invalid
        );
        message.as_object_mut().unwrap().remove("zoom");
        assert_eq!(
            check_action(&snapshot, &message),
            ActionDisposition::Current
        );
        message["revision"] = json!(3);
        assert_eq!(check_action(&snapshot, &message), ActionDisposition::Stale);
    }

    #[test]
    fn accepts_jewel_draw_acknowledgements_only_for_the_current_selection() {
        let snapshot = json!({"sessionId":"current", "revision":4, "selectedNodeId":"21984"});
        let mut message = json!({"type":"tree.rendered", "sessionId":"current", "revision":4,
            "socketId":"21984", "jewelDrawn":true, "projectedAscendancy":"Stormweaver"});
        assert_eq!(
            check_action(&snapshot, &message),
            ActionDisposition::Current
        );
        message["revision"] = json!(3);
        assert_eq!(check_action(&snapshot, &message), ActionDisposition::Stale);
        message["revision"] = json!(4);
        message["socketId"] = json!("26196");
        assert_eq!(
            check_action(&snapshot, &message),
            ActionDisposition::Invalid
        );
    }

    #[test]
    fn validates_radius_draws_against_the_active_preview() {
        let snapshot = json!({"sessionId":"current", "revision":4,
            "jewelRadiusPreview":{"nodeId":"21984", "radiusIndex":8}});
        let mut message = json!({"type":"tree.radiusDrawn", "sessionId":"current", "revision":4,
            "nodeId":"21984", "radiusIndex":8, "inner":1320, "outer":1680});
        assert_eq!(
            check_action(&snapshot, &message),
            ActionDisposition::Current
        );
        message["revision"] = json!(3);
        assert_eq!(check_action(&snapshot, &message), ActionDisposition::Stale);
        message["revision"] = json!(4);
        message["radiusIndex"] = json!(1);
        assert_eq!(
            check_action(&snapshot, &message),
            ActionDisposition::Invalid
        );
        message["radiusIndex"] = json!(8);
        message["inner"] = json!(1700);
        assert_eq!(
            check_action(&snapshot, &message),
            ActionDisposition::Invalid
        );
    }

    #[test]
    fn viewport_reports_require_smoke_mode() {
        let mut snapshot = json!({"sessionId":"current", "revision":4});
        let report = json!({"type":"tree.viewport", "sessionId":"current", "revision":4,
            "width":800, "height":400, "bufferWidth":1200, "bufferHeight":600,
            "dpr":1.5, "zoom":0.2, "hoveredNode":"21984", "pointer":[400,200]});
        assert_eq!(check_action(&snapshot, &report), ActionDisposition::Invalid);
        snapshot["diagnoseViewport"] = json!(true);
        assert_eq!(check_action(&snapshot, &report), ActionDisposition::Current);
    }

    #[test]
    fn rendered_allocation_reports_require_smoke_mode_and_bounded_node_ids() {
        let mut snapshot = json!({"sessionId":"current", "revision":4, "selectedNodeId":null});
        let mut report = json!({"type":"tree.rendered", "sessionId":"current", "revision":4,
            "socketId":null, "jewelDrawn":false, "projectedAscendancy":null,
            "allocation":{"count":2, "nodeIds":["44871","30346"]}});
        assert_eq!(check_action(&snapshot, &report), ActionDisposition::Invalid);
        snapshot["diagnoseViewport"] = json!(true);
        assert_eq!(check_action(&snapshot, &report), ActionDisposition::Current);
        report["allocation"]["nodeIds"] = json!(["44871", "invalid"]);
        assert_eq!(check_action(&snapshot, &report), ActionDisposition::Invalid);
    }
}
