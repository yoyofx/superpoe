use super::{equipment_comparison_payload, finish_equipment_comparison};
use serde_json::json;

#[test]
fn equipped_request_passes_the_same_identity_to_both_lua_contexts() {
    let (payload, id) = equipment_comparison_payload(&json!({
        "xml": "<PathOfBuilding2/>", "raw": "test item",
        "slotName": "Ring 1", "buildItemId": "8"
    }))
    .unwrap();
    assert_eq!(id.as_deref(), Some("8"));
    assert_eq!(payload["context"]["buildItemId"], "8");
    assert_eq!(payload["candidate"]["buildItemId"], "8");
    assert_eq!(payload["candidate"]["source"], "equipment-slot");
    assert_eq!(payload["sourceSlotName"], "Ring 1");
    assert_eq!(payload["slotOnlyTooltips"], true);
    assert_eq!(payload["candidate"]["runeBehavior"], "keep");
    assert_eq!(payload["candidate"]["anointBehavior"], "keep");
}

#[test]
fn custom_candidate_contract_is_unchanged_without_equipped_identity() {
    let (payload, id) = equipment_comparison_payload(&json!({
        "xml": "<PathOfBuilding2/>", "raw": "test item", "slotName": "Ring 1"
    }))
    .unwrap();
    assert!(id.is_none());
    assert!(payload["candidate"].get("buildItemId").is_none());
    assert!(payload["context"].get("buildItemId").is_none());
    assert_eq!(payload["candidate"]["source"], "custom");
    assert_eq!(payload["slotOnlyTooltips"], true);
    let generic = json!({"success": true, "groups": [{"operation":"equip"}]});
    assert_eq!(
        finish_equipment_comparison(generic.clone(), None, None),
        generic
    );
}

#[test]
fn equipped_identity_requires_a_valid_slot_and_canonical_safe_integer() {
    for id in [
        "",
        "0",
        "01",
        "-1",
        "+1",
        "1.0",
        "1\n",
        "9007199254740992",
        "18446744073709551616",
    ] {
        assert!(
            equipment_comparison_payload(&json!({
                "xml": "x", "raw": "r", "slotName": "Ring 1", "buildItemId": id
            }))
            .is_err(),
            "accepted item ID {id:?}"
        );
    }
    for slot in [json!(null), json!(""), json!("Ring\n1")] {
        assert!(
            equipment_comparison_payload(&json!({
                "xml": "x", "raw": "r", "slotName": slot, "buildItemId": "8"
            }))
            .is_err()
        );
    }
    assert!(
        equipment_comparison_payload(&json!({
            "xml": "x", "raw": "r", "buildItemId": "8"
        }))
        .is_err()
    );
}

#[test]
fn confirmation_requires_a_single_verified_comparison_in_the_selected_slot() {
    let toggle = json!({"success":true,"groups":[{
        "slotName":"Flask 2", "operation":"toggle-off", "toggledItemId":"3"
    }]});
    assert_eq!(
        finish_equipment_comparison(toggle.clone(), Some("3"), Some("Flask 2"))["comparedItemId"],
        "3"
    );
    assert!(
        finish_equipment_comparison(toggle, Some("3"), Some("Flask 1"))["comparedItemId"].is_null()
    );
    let valid = json!({"success": true, "groups": [
        {"slotName": "Ring 1", "operation": "remove", "replacedItemId": "8"}
    ]});
    assert_eq!(
        finish_equipment_comparison(valid.clone(), Some("8"), Some("ring  1"))["comparedItemId"],
        "8"
    );
    for invalid in [
        json!({"success": false, "groups": [{"slotName":"Ring 1", "operation":"remove", "replacedItemId":"8"}]}),
        json!({"success": true, "groups": [{"slotName":"Ring 2", "operation":"remove", "replacedItemId":"8"}]}),
        json!({"success": true, "groups": [{"slotName":"Ring 1", "operation":"remove", "replacedItemId":"9"}]}),
        json!({"success": true, "groups": [{"slotName":"Ring 1", "operation":"equip", "replacedItemId":"8"}]}),
        json!({"success": true, "groups": [{"slotName":"Flask 1", "operation":"toggle-off"}]}),
        json!({"success": true, "groups": []}),
        json!({"success": true, "groups": [valid["groups"][0], valid["groups"][0]]}),
    ] {
        let mut invalid = invalid;
        invalid["comparedItemId"] = json!("8");
        assert!(
            finish_equipment_comparison(invalid, Some("8"), Some("Ring 1"))
                .get("comparedItemId")
                .is_none()
        );
    }
    assert!(
        finish_equipment_comparison(valid, Some("8"), None)
            .get("comparedItemId")
            .is_none()
    );
}
