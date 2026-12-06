use super::*;
use nsh_core::{ApproxTextEngine, MountBatch, access::Capabilities};
use nsh_engine::{Bundle, Engine, EngineConfig, MountSink};
use std::{fs, sync::mpsc, time::Duration};

pub(super) struct NoWindows;

impl MountSink for NoWindows {
    fn submit(&self, _: MountBatch) {}
}

const PROBE: &str = r#"
import { host } from 'nsh';
const read = (name, args) => host.call(`storyGuide.${name}`, args, { timeout: 0 });
const hash = async text => Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
    byte => byte.toString(16).padStart(2, '0')).join('');
(async () => {
    try {
        const library = await read('read');
        const chapters = [];
        let guideImage = null;
        for (const chapter of library.chapters) {
            const maps = [];
            for (const map of chapter.maps) {
                if (Object.prototype.hasOwnProperty.call(map, 'image')) throw new Error('Map bytes leaked into the catalog');
                const image = await read('map', { chapterId: chapter.id, mapId: map.id });
                maps.push({ id: map.id, title: map.title, sha256: await hash(image) });
            }
            if (guideImage === null) {
                const node = chapter.nodes.find(node => node.guideImages?.[0]?.hasImage);
                if (node) {
                    const image = await read('guideImage', { chapterId: chapter.id, nodeId: node.id, imageIndex: 0 });
                    guideImage = { chapter: chapter.id, node: node.id, sha256: await hash(image) };
                }
            }
            const nodeRows = chapter.nodes.map(node => [node.id, node.mapId, node.title, node.areaId ?? null]);
            chapters.push({ id: chapter.id, title: chapter.title, maps, nodes: nodeRows.length,
                nodesSha256: await hash(JSON.stringify(nodeRows)), routeSha256: await hash(JSON.stringify(chapter.flowOrder)) });
        }
        host.post('fixture.storyResult', { revision: library.revision, chapters, guideImage });
    } catch (error) {
        host.post('fixture.storyResult', { error: String(error) });
    }
})();
"#;

fn probe(profile: &Path, resources: &Path) -> Value {
    let host = HostChannel::new();
    register_readonly(&host, profile, resources);
    let (send, receive) = mpsc::channel();
    host.handle("fixture.storyResult", move |mut call| {
        let _ = send.send(call.take_data());
    });
    let mut bundle = Bundle::source(PROBE.to_owned());
    let commands: Vec<_> = READ_COMMANDS
        .into_iter()
        .chain(["fixture.storyResult"])
        .collect();
    bundle.policy.declared = Some(Capabilities::from_json(&json!({"host": commands})).unwrap());
    let mut config = EngineConfig::new(bundle);
    config.host = host;
    let _engine = Engine::start(config, || ApproxTextEngine, NoWindows).unwrap();
    receive
        .recv_timeout(Duration::from_secs(60))
        .expect("no story guide IPC result")
}

fn expected(text: &str) -> Value {
    let library = StoryLibrary::parse(text).unwrap();
    let mut guide_image = None;
    let chapters: Vec<_> = library.chapters.iter().map(|chapter| {
        let maps: Vec<_> = chapter.maps.iter().map(|map| json!({
            "id": map.id, "title": map.title, "sha256": revision(&map.image),
        })).collect();
        if guide_image.is_none() {
            guide_image = chapter.nodes.iter().find_map(|node| {
                let image = node.images.first().filter(|image| !image.url.is_empty())?;
                Some(json!({"chapter": chapter.id, "node": node.id, "sha256": revision(&image.url)}))
            });
        }
        let nodes: Vec<_> = chapter.nodes.iter().map(|node| json!([node.id, node.map_id, node.title, node.area_id])).collect();
        json!({"id": chapter.id, "title": chapter.title, "maps": maps, "nodes": nodes.len(),
            "nodesSha256": revision(&serde_json::to_string(&nodes).unwrap()),
            "routeSha256": revision(&serde_json::to_string(&chapter.flow_order).unwrap())})
    }).collect();
    json!({"revision": revision(text), "chapters": chapters, "guideImage": guide_image})
}

#[test]
#[ignore = "requires the complete packaged story resource"]
fn reads_packaged_story_through_readonly_host() {
    let resources = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap());
    let bundled = resources.join(BUNDLED_LIBRARY);
    let original = library::read_text(&bundled, MAX_BYTES).unwrap();
    let profile = tempfile::tempdir().unwrap();
    let user = profile.path().join(USER_LIBRARY);
    let actual = probe(profile.path(), &resources);
    assert_eq!(actual, expected(&original));
    let chapters = actual["chapters"].as_array().unwrap();
    let total_nodes = chapters
        .iter()
        .map(|chapter| chapter["nodes"].as_u64().unwrap())
        .sum::<u64>();
    let total_maps = chapters
        .iter()
        .map(|chapter| chapter["maps"].as_array().unwrap().len())
        .sum::<usize>();
    assert_eq!((chapters.len(), total_maps, total_nodes), (5, 5, 92));
    assert!(fs::read_dir(profile.path()).unwrap().next().is_none());

    let small_map = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRuwAAAAASUVORK5CYII=";
    let mut user_library = json!({"format": LIBRARY_FORMAT, "schemaVersion": 1, "contentVersion": "test", "updatedAt": "2026-12-07T00:00:00Z",
        "chapters": [{"id": "custom", "title": "Custom route", "flowOrder": ["first"],
            "maps": [{"id": "map", "title": "Custom map", "image": small_map}],
            "nodes": [{"id": "first", "mapId": "map", "title": "Custom node", "description": "Fixture", "x": 50, "y": 50, "next": null}]}]});
    let text = user_library.to_string();
    fs::write(&user, &text).unwrap();
    assert_eq!(probe(profile.path(), &resources), expected(&text));
    assert_eq!(fs::read_to_string(&user).unwrap(), text);
    user_library["chapters"][0]["nodes"][0]["mapId"] = json!("missing");
    let invalid = user_library.to_string();
    fs::write(&user, &invalid).unwrap();
    assert!(
        probe(profile.path(), &resources)["error"]
            .as_str()
            .unwrap()
            .contains("Invalid story node")
    );
    assert_eq!(fs::read_to_string(&user).unwrap(), invalid);
    assert_eq!(
        revision(&library::read_text(&bundled, MAX_BYTES).unwrap()),
        actual["revision"].as_str().unwrap()
    );

    let evidence = json!({"mode":"headless NSH HostChannel", "architecture":std::env::consts::ARCH,
        "appKit":"not exercised", "bundled":actual, "chapters":chapters.len(), "maps":total_maps, "nodes":total_nodes,
        "userLibraryTookPrecedence":true, "invalidMapReferenceRejected":true, "readsDidNotWrite":true});
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_REPLAY_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story guide: 5 chapters, 5 embedded maps, 92 nodes, user precedence and invalid map rejected without writes"
    );
}
