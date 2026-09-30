---
name: performance
description: Performance budget and simulation LOD rules for desktop and mobile browsers. Use when adding anything that renders or simulates per frame.
---
# Performance Skill

Targets: desktop, modern mobile browsers, potentially lower-end devices.
Use LOD, pooling, atlases, instancing, chunk streaming, occlusion, simplified
distant NPCs/traffic, baked/static lighting where appropriate.

Simulation LOD: near = FULL, medium = REDUCED (path following), far = STATISTICAL.
Only nearby chunks contain full NPC simulation, full traffic, detailed collision,
interactive POIs.

Acceptance: increasing map size should not linearly increase CPU/GPU cost.
