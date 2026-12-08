# Agent Note: Robot specification output-token cap

Status: implemented

English | [中文](2026-12-01-robot-spec-output-token-cap.zh.md)

## Problem

A robot run whose model reply hit the provider's output limit ended as `run ended with max-tokens`, while a chat showed the same event as a reply that could continue. Neither surface offered a way to set the limit for one robot: the harness sends an output cap only when the model route declares one, so a robot inherited whatever the provider defaulted to, and a run had no field to override it without changing every user of that model.

## Decision

`GoalSpec.maxOutputTokens` is an optional positive integer. The runtime passes it as the Agent's `maxTokens`, so the value becomes the output cap of every model request a run makes, whether the specification names a model route or keeps the deployment default. Omission sends no cap, leaving the adapter's configured limit or the provider's own default in force.

The field caps each request, not the sum across a turn. One assistant reply is one request, and the agent loop has no turn-total token budget; a run that answers in several requests applies the cap to each one. The editor states that reading with an empty-by-default number field whose placeholder names the provider cap.

## Alternatives considered

**A turn-total budget enforced by the agent loop.** This would require a loop change and a new session event, and it would not express the case that produced the field: a single reply the provider cut short. The existing per-request cap reaches the model request without touching the loop.

**Derive the cap from `goal.budget.tokens`.** The budget is a per-run total recorded for planning and not enforced, and deriving a request cap from it would turn a declared budget into a wire parameter with a different meaning.

**Attach the cap to `goal.model`.** A robot that keeps the deployment default model has no `RobotModel` to attach it to, yet that robot needs the same override.

## Consequences

- Older specifications keep their behavior: the field is optional, and the local provider's validation accepts its absence.
- A value above what the provider accepts fails the request instead of truncating it; the deployment's real capacity is the ceiling.
- The hidden preset fingerprint does not include the cap, so changing it applies to the next Agent created for the robot rather than replacing a live composition.
- `goal.budget` remains unenforced; the README limitation names `maxOutputTokens` as the one output limit the request applies.
- Tests cover schema acceptance and rejection, both model-route shapes reaching the Agent options, and the editor writing and clearing the value.