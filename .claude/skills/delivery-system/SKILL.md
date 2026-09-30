---
name: delivery-system
description: Chowdeck-style food delivery loop integrated into the same city. Use when changing orders, restaurants, customers or delivery payouts.
---
# Delivery System Skill

## Lifecycle
AVAILABLE → ACCEPTED → DRIVING_TO_RESTAURANT → ARRIVED → ORDER_PICKUP →
DRIVING_TO_CUSTOMER → ARRIVED → DELIVERY_HANDOFF → PAYMENT → COMPLETED

Failure: RESTAURANT_DELAY, CUSTOMER_UNAVAILABLE, ORDER_CANCELLED,
PLAYER_CANCELLED, TIMEOUT, VEHICLE_FAILURE

## Order
restaurant, customer, food type, order value, preparation time, pickup window,
delivery deadline, distance, expected payout.

## Restaurants
location, cuisine, popularity, preparation time, operating hours, order volume.

## Customers
location, delivery preferences, availability, neighborhood, patience.

## Core tradeoff
Passenger trip vs food delivery vs positioning for future demand.
This creates the core strategic layer.
