# microGRASP

A viewer for 3D grain microstructures of metals, controlled with hand gestures through a webcam, for talks, outreach and teaching.

## Data

**Microstructure**:
One 3D grain map of a material, such as one DREAM3D file or one Neper tessellation. It is the unit the user loads, views and swipes between.
_Avoid_: Sample, dataset, scene, volume

**Grain**:
A connected region of one crystal orientation within a Microstructure, identified by a grain ID.
_Avoid_: Feature (DREAM3D's term), cell, region

**GrainMap**:
The common model every reader produces from a Microstructure: grain IDs per voxel, one orientation and phase per Grain, and the per-Grain table.
_Avoid_: Grain model, microstructure object

**Bundle**:
The exported, ready-to-view package of one Microstructure, which is what the viewer loads.
_Avoid_: Scene bundle, scene, export

**Gallery**:
The ordered set of Bundles a user swipes through during a demo.
_Avoid_: Playlist, collection

## Interaction

**Presenter hand**:
A tracked hand that appears larger than the size threshold, roughly one within 2 m of the camera; only Presenter hands drive Gestures, at most two at a time.
_Avoid_: Active hand, user hand

**Pose**:
A static hand shape: fist, open palm, point, pinch, V-sign, thumbs up or little finger (the little finger alone held up, the thumb and other fingers curled).
_Avoid_: Hand sign, gesture (for static shapes)

**Gesture**:
A Pose, held or moved, that the gesture engine recognises as meaningful, such as a swipe or a pinch-and-drag.
_Avoid_: Motion, hand action

**Mode**:
The current interaction context (Navigate, Pick or Slice) that decides what a Gesture means.
_Avoid_: State, tool

**Highlighted Grain**:
The Grain currently under the pointing cursor, before any pinch.
_Avoid_: Hovered, active

**Selected Grain**:
The one Grain picked with a pinch, whose info card is shown; a held little-finger Pose deselects it.
_Avoid_: Active grain, picked grain, focused grain

**Command**:
A viewer operation, such as orbit, select Grain or move the slice plane, triggered by a Gesture, or by mouse or keyboard during development.
_Avoid_: Action, event

## Viewing

**Slice plane**:
The movable plane that cuts through the Microstructure.
_Avoid_: Clipping plane, section plane, cut

**Cap**:
The solid, coloured cross-section drawn on the Slice plane, like an EBSD map.
_Avoid_: Section, cut face, cross-section

**Explode**:
Moving all Grains outward from the Microstructure's centre so their shapes can be seen.
_Avoid_: Expand, spread

**Pull-out**:
Moving the Selected Grain out of the Microstructure while the rest fade.
_Avoid_: Extract, drag-out
