# La Misión kit

`src/city/hoods/mission.js` (colours in `mission.colors.js`). Bench: `/workshop/?model=<id>`, shots with `node tools/hoodshot.mjs --ids <id>`.

The metro's Latino neighbourhood, south of the river between Chinatown and the harbor (Tyler,
2026-12-27: "a proper like Latino Hispanic town that has some [papel picado] ... visually very
striking and fun"). Hot stucco, terracotta, whitewash, and cut paper across every street.

## Filler looks

- `mission-casas`: a row of low stucco shops on the +Z front, a taller row behind fronting +X
- `mission-mural`: one long building whose +Z wall is a mural, a taqueria on its +X end
- `mission-vecindad`: a two-storey row across the back, a tiled yard with a tree, a food stand and paper over it
- `mission-tienda`: one low corner store under a tiled hip roof, awnings and fruit crates on both seen sides

## Landmarks

- `mission-church`: the church, two bell towers and a tiled nave
- `mission-plaza`: plaza with a kiosko and a taco truck
- `mission-mercado`: the market hall
- `mission-patio`: an arcaded courtyard (a landmark so that four slots do not repeat the church)

## Papel picado

`picado()` lays a sagging string and a paper every 0.78 along it; every paper of a piece (or of the
whole hood's street dressing) is one instance of one `flagSet` banner mesh and waves. The papers are
**unlit** (`flagSet`'s `unlit`): a lit pane seen from its shaded side goes to the ambient colour,
and a string is seen from both sides all day. `dress` strings three across each street where two of
the hood's blocks face each other, so the paper stops where the hood does.

**A string must not run along the camera's diagonal.** From the middle of a lot out to its near or
far corner the string is seen end-on and draws as one vertical stroke; the plaza and the patio both
did. Strings go across the diagonal (to the two side corners) or along a block edge.

## Not done

- The palms are `treeParts` grown leggy, as the boardwalk's are. They read as trees, not palms.
