# Rastr

**[rastr.raksky.com](https://rastr.raksky.com)**

Turns videos and images into dither, halftone, an LED wall, ASCII or scanlines. It runs in the browser and uploads nothing. Save the result as MP4, MOV, GIF, PNG, a standalone HTML page or a snippet for your site.

```bash
npm install
npm run dev     # open the printed address and drop a file in
npm test
npm run build   # static build in dist/
```

Until a file is open the page plays a demo scene: you can try the looks on it, but not export it.

## Looks

The strip under the preview shows five presets on the current frame: Bayer, Pocket, Neon ASCII, LED wall and CRT. A preset resets the look, colour, dither and tone, then sets its own values, including export scale and detail. It leaves aspect ratio and frame rate alone.

- **Shape:** pixels, LED dots, halftone, diamond halftone, ASCII, scanlines. For both halftones the dot area equals the tone, in 16 sizes. Diamonds touch corner to corner at 50% and merge past it; where two meet, the bigger one wins. ASCII uses all ten characters of its ramp.
- **Detail:** dots on the long side of the frame.
- **Export scale:** pixels per dot in the exported file.
- **Glow** is measured in cells, so the preview and the file match. On a light background ink bleeds instead.
- **Twinkle** depends on the cell and the source time: the preview, exports and the HTML player flare identically.
- **Dither:** threshold, Bayer 2/4/8, blue noise, Floyd–Steinberg, Atkinson, Jarvis–Judice–Ninke, Stucki, Sierra Lite.
- **Colour:** mono (ink and paper), original colours (2–6 levels per channel), or a palette of 2–16 colours that can be picked from the source. The nearest colour is matched in OKLab.

Mono always stays a positive: if the ink is lighter than the paper, it draws the light areas. Use Invert for a negative.

To enter an exact value, click the number next to a slider and type.

## Keys

Space plays and pauses, S shows the source, M toggles sound, I and O set the clip's in and out points, A adds the clip. They work in any keyboard layout.

If the list has clips, each one is saved as its own file. Click a clip to play it on a loop. PNG always saves the current frame.

## Export

| Format | Notes |
|---|---|
| MP4, MOV | H.264 with sound. Use a scale of 3× or more: compression blurs smaller dots. |
| GIF | Colours are exact without glow and twinkle. With them, the look's own colours stay exact and the in-between ones are picked per frame. At most 50 frames per second. |
| PNG | Lossless. |
| HTML | One file, no dependencies. Pauses off screen and on click, and honours reduced motion. A page can hold several snippets. The lens shows a second look in a circle under the pointer. |

Needs a browser with WebCodecs. Tested in Chromium.

## Command line

Needs ffmpeg (`brew install ffmpeg`). The "Copy as command" button gives you a command with the current settings.

```bash
npm run cut -- trip.mp4 --clip 0:01.250-0:02.500 --clip finale=12-14.5 --preset neonascii --format gif
npm run cut -- trip.mp4 --preset led --set glow=0.8 --scale 6 --aspect 9:16
npm run cut -- trip.mp4 --tile-size 1920x1080 --tile led,width=160 --tile bayer --tile crt,algorithm=atkinson
npm run cut -- --help
```

Existing files are not overwritten without `--force`. Clips are cut on whole frames and can come out up to one frame short.

## Showcase

`npm run site` builds `site/index.html`; view it at `/site/` while `npm run dev` is running. Until you add your own pieces it makes four demo scenes. Put yours in `site/pieces/`, named `<work>-<number>-<look>-embed.html`:

```bash
npm run cut -- trip.mp4 -c trip-1=3-9 -p led -f html --embed snippet --set embedFit=cover --lens ascii -o site/pieces/
```

E turns on headline editing. Paste the copied positions into `POSITIONS` in `site/template.html`.

## Layout

- `src/dither.js`, `color.js`, `bluenoise.js`: the core: tone, algorithms, palettes
- `src/looks.js`, `glow.js`, `twinkle.js`, `render.js`: drawing; the first three are embedded in HTML exports
- `src/pack.js`, `player.js`, `encode.js`: frame packing, the HTML player, GIF and HTML writers
- `src/export.js`: browser codecs (Mediabunny, gifenc), loaded when a video opens or an export starts
- `src/preview*.js`: the preview, in a worker
- `src/main.js`, `controls.js`: the page
- `scripts/cut.js`, `scripts/site.js`: the command line and the showcase

Adding `?test` to the address exposes `window.__rastr` for automated checks.

The feature set follows [lumen](https://github.com/matthewhamilton3141/lumen); the code is written from scratch. MIT license.
