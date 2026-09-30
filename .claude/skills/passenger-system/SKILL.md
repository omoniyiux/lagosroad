---
name: passenger-system
description: Passenger request lifecycle, pricing and UX. Use when changing ride requests, fares, boarding or passenger NPC behaviour.
---
# Passenger System Skill

## Request
pickup location, destination, passenger type, estimated distance, estimated time,
expected fare, urgency, luggage, special requirements.

## Lifecycle
REQUESTED → OFFERED → ACCEPTED → DRIVING_TO_PICKUP → ARRIVED → PASSENGER_BOARDING
→ IN_TRANSIT → ARRIVED_AT_DESTINATION → PASSENGER_EXITING → COMPLETED

Failure states: DECLINED, EXPIRED, CANCELLED, NO_SHOW, FAILED

## Behaviour
Passengers wait, look for vehicle, enter, remain seated, exit, occasionally
cancel, react to excessive delays. Do not make passengers teleport.

## Pricing
Distance, time, demand, traffic, surge, vehicle type, trip category.
All pricing must be configurable.

## Gameplay decisions
Accept nearby cheap trip? Long trip? Risk traffic? Drive toward high-demand
neighborhood? Continue delivering food?

## UX
Communicate pickup, destination, estimated fare, distance, estimated duration.
Do not overload the player.
