---
name: traffic-ai
description: Systemic Lagos traffic (danfo, car, okada, keke, bus, truck). Use when changing NPC vehicle behaviour, spawning or traffic performance.
---
# Traffic AI Skill

Vehicle types with distinct behaviour: danfo, car, taxi, motorcycle, tricycle, truck, bus.

Traffic depends on road type, time, neighborhood, congestion, destination,
vehicle type, weather, intersections.

Vehicles follow roads, stop, accelerate, overtake, change lanes, turn, queue,
react to obstacles.

Lagos-specific (where appropriate): informal stopping, passenger loading,
aggressive merging, roadside parking, motorcycles filtering through traffic,
temporary congestion. Avoid turning every NPC into a reckless driver.

Performance: pooling, simplified distant simulation, LOD AI, spawn/despawn
zones. Distant traffic should not run full physics.
