# Vídeo Pronto

A responsive, buildless static page with two browser-side flows:

- Download a combined audio/video file from a direct media URL.
- Create a vertical remix from a video file selected on the user's computer, with a trim range and text overlay. Export is recorded locally in the browser as WebM.

## Run locally

Open `index.html` in a browser or serve this directory with any static file server.

## Deploy

Publish the repository root with GitHub Pages. The site has no build step and no third-party runtime dependencies.

## Browser behavior

Direct media downloads require the file host to allow cross-origin requests. YouTube watch links open on YouTube itself. The remix editor uses the local file selected in the browser and does not upload it to a server.
