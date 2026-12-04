# RoomPlan single-room import

The converter imports native **processed Apple RoomPlan schema version 2 JSON** into ordinary editable Pascal walls, doors, windows, passages, a floor zone, and representative object models. It runs locally and uses the existing isolated scene runtime, room command, opening planner, reconciliation, and scene validator. The input is never changed.

## In the editor

Open Settings → Load Build, select `room.json`, review the node counts and conversion warnings, and confirm the load. Keep the original phone export. ZIP unpacking is not part of the picker yet: extract the ZIP and select its native `room.json`, not `observations.json`, `raw.json`, or the USDZ model.

The existing confirmation behavior applies: Load Build replaces the open scene. Save existing edits first. The converter only prepares a new document; preparing or rejecting a file never mutates the live scene. When the host provides a project file sink, the original source file goes through that same sink as other Load Build sources.

## Command line

After installing the repository's locked dependencies and building its packages:

```sh
bun scripts/convert-roomplan.ts /path/to/room.json /path/to/new-output-directory
```

The output directory must not already exist. The command writes:

- `room.pascal.json`: an editable Pascal scene accepted by Load Build.
- `source-room.json`: the exact original input, including unknown Apple fields.
- `import-report.json`: source-to-node IDs, conversion assumptions, diagnostics, coordinate datum, and conversion fidelity errors in metres, including object corner error.

Both entry points call `prepareCaptureImport` from `@pascal-app/core/capture-import`. `decodeRoomPlan` is also available from the data-only `@pascal-app/core/capture` entry point. Hosts load their node definitions before capturing the execution context. Fixed input and import identity produce stable node IDs. No account, hosted conversion, model download, or AI service is used.

## Scope and assumptions

The converter requires one horizontal detected floor polygon and upright straight rectangular wall/opening surfaces. It applies Apple's column-major local-to-world transforms, preserves XZ coordinates, and subtracts the detected floor Y once to put the walking surface at zero. Polygon corners are transformed from local XY; concave/angled plans are supported. Floor-boundary spans without observed walls become nonphysical separators, with a warning; physical walls are never filled in from a bounding rectangle.

Wall thickness defaults to an **assumed 0.10 m**, extending away from the detected room interior, so the observed interior face stays on the source line. Floor construction is assumed 0.10 m; its walking surface stays at zero. Storey height is provisional, based on the tallest detected wall. No ceiling or property boundary is inferred; the required Site container has no parcel polygon. The API accepts a `wallThickness` option from 0.02 to 1 m.

Wall-side matching uses the winding of overlapping, nearly parallel floor edges, including short edges around small detected slivers. RoomPlan can also retain a wall continuing beyond a floor corner. Its thickness side can be inferred from a connected or partially overlapping floor edge, with a `wall_face_continuation` warning. Both measured wall endpoints and the detected floor shape are preserved. Boundary matches must be within 1 mm, and conflicting or missing side evidence still blocks conversion.

Openings use source parent IDs, or a unique geometric host when the parent is absent. Implicit host candidates must fit the complete opening and preserve its geometry after the normal placement clamp. A missing explicit parent, ambiguous host, or placement that would move/resize an opening more than 1 mm blocks conversion. Source and converted wall/opening rectangles are compared in world coordinates, including all four corners, so sideways movement, rotation and tilt cannot hide behind an unchanged projected center. The report includes opening center and corner errors. Reconciliation is checked for changes to wall endpoints/heights, opening placement/sizes, and the floor datum. These errors measure conversion changes, not the accuracy of the phone's scan. Source-specific errors include the source identifier to help locate the affected observation.

Unsupported schema versions, curves, tilted/nonrectangular surfaces, multiple floors/storeys, invalid matrices, missing floor polygons, and malformed source identifiers fail explicitly. Detected objects become ordinary editable procedural items, fitted to their measured width, height, depth, position and yaw. The bundled `roomplan-objects@1` catalog covers all 16 object categories: storage, refrigerator, stove, bed, sink, washer/dryer, toilet, bathtub, oven, dishwasher, table, sofa, chair, fireplace, television and stairs. Models include category details such as chair legs and backs, appliance panels, basins and stair treads. Their dimensions remain editable, and material parts use normal paintable slots. Thin details stay inside the measured envelope at the recipe's 1 mm primitive limit.

Source categories, confidence, attributes and parent identifiers remain in metadata and provenance; source parent identifiers do not imply Pascal hosting. Raised cabinets keep their scanned elevation. The 2D view uses self-contained top-view symbols generated from the same models (dashed for bounds above 1.2 m), including objects above the usual plan cut. Shape details and finishes are representative, not measured by the scan. Unknown categories receive a generic bounding volume, and malformed or tilted object bounds are rejected explicitly. Detected stairs remain a representative scanned object, without inferred structural connections between levels.

Existing native JSON exports work without an app update or a new scan. Reimport the original `room.json` to generate the category models; previously saved Pascal scenes retain their stored recipes. The converter does not load a USDZ reference layer, merge multiple rooms, or accept a new scan into an already edited scene.

The generated scene uses normal Pascal nodes, so editing, JSON save/reload, and existing rendering remain available. Keep the source ZIP and conversion report with the scene; a bare Pascal scene is not a portable archive of its source model.

## Checks

```sh
bun run --cwd packages/core build
bun test packages/core/src/capture-import packages/editor/src/lib/prepare-build-import.test.ts
bun run --cwd packages/editor check-types
```

Focused tests cover asymmetric transforms, floor datum, opening sizes and world-space fidelity, deterministic isolated conversion, actual scene load/edit/save, incomplete walls, corner continuations, short floor slivers, implicit host compatibility, rejection paths, and the Load Build adapter. Object checks cover all 16 category models, resizable bounds, thin detections, raised cabinets, yaw, source metadata, unknown categories and source identifiers matching object prototype keys. Rendering checks cover every category's actual 3D vertices and rotated 2D symbols. Tilted transforms and degenerate or crossed wall/opening perimeters are rejected. A real-room conversion has also passed against the built-in node registry; private capture fixtures are not committed.
