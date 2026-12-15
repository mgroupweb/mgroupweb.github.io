# Assets credits (Mgroup Strike)

Third-party files in this folder are released under **CC0 1.0 Universal (public domain)** or
**Creative Commons Attribution 3.0** (CC-BY 3.0, https://creativecommons.org/licenses/by/3.0/).
CC-BY files are credited below and in the game menu. Textures were downscaled to 512 px.

| File | Source | Author | License |
|---|---|---|---|
| `models/robot.glb` | RobotExpressive, three.js examples r128: https://github.com/mrdoob/three.js/tree/r128/examples/models/gltf/RobotExpressive | Tomás Laulhé (Quaternius), modifications by Don McCurdy | CC0 1.0 |
| `models/fighter.glb` | "Soldier", Poly Pizza: https://poly.pizza/m/XT8jgwSesV | KolosStudios | CC-BY 3.0 |
| `models/ak47.glb` | "Ak47", Poly Pizza: https://poly.pizza/m/5HaOYIsAtE | AdamKokrito | CC-BY 3.0 |
| `models/fps_akm.glb` | "Fps Rig AKM", Poly Pizza: https://poly.pizza/m/U6l6wjxFhC | J-Toastie | CC-BY 3.0 |
| `models/fps_glock.glb` | "Fps Rig" (Glock 19), Poly Pizza: https://poly.pizza/m/uxko5LkGia | J-Toastie | CC-BY 3.0 |
| `models/wooden_crate_01/*` | https://polyhaven.com/a/wooden_crate_01 | Poly Haven | CC0 1.0 |
| `models/barrel_03/*` | https://polyhaven.com/a/barrel_03 | Poly Haven | CC0 1.0 |
| `models/metal_office_desk/*` | https://polyhaven.com/a/metal_office_desk | Poly Haven | CC0 1.0 |
| `tex/smooth_concrete_floor.jpg` | https://polyhaven.com/a/smooth_concrete_floor | Poly Haven | CC0 1.0 |
| `tex/interior_tiles.jpg` | https://polyhaven.com/a/interior_tiles | Poly Haven | CC0 1.0 |
| `tex/plastered_wall.jpg` | https://polyhaven.com/a/plastered_wall | Poly Haven | CC0 1.0 |
| `tex/metal_plate.jpg` | https://polyhaven.com/a/metal_plate | Poly Haven | CC0 1.0 |
| `tex/corrugated_iron.jpg` | https://polyhaven.com/a/corrugated_iron | Poly Haven | CC0 1.0 |
| `tex/asphalt_02.jpg` | https://polyhaven.com/a/asphalt_02 | Poly Haven | CC0 1.0 |
| `tex/dirty_carpet.jpg` | https://polyhaven.com/a/dirty_carpet | Poly Haven | CC0 1.0 |

Library: three.js r128 and GLTFLoader (MIT), loaded from cdnjs / jsDelivr.

Usage notes: `fighter.glb` is used for both teams, recoloured in code (Null Crew = desert tan, QA = navy). QA keeps the model's own M4; for Null Crew the M4 is hidden and `ak47.glb` is placed in the same hand. The model ships one static pose, so walking, aiming, flinching and falling are animated in code. `fps_akm.glb` and `fps_glock.glb` are the first person arms and weapons with their own idle, shoot and reload animations (sleeve colour changed in code). No file was modified.

Everything else (levels, HUD, synthesized WebAudio sounds, story, code animation) is original work by Mgroup.
No models, maps, sounds, logos or names from Counter-Strike or any other commercial game are used.
