# Meta Gallery Easier

Open-source local gallery organizer for Quest screenshots and recordings.

**Prototype status:** this app does not connect to Meta cloud storage. Meta does not currently document a public API for full access to a user's synced Quest gallery. It will not request your Meta password or pretend cloud sync works.

## Run

Open `index.html` in a modern browser, or run `python -m http.server 8000` and visit http://localhost:8000.

## Current features

- Import local photos and videos
- Filter by year, month, and headset label
- Search filenames and sort by date or name
- Responsive phone and desktop layout
- No uploads, analytics, or account required

Imported media stays in the browser session and is not uploaded. Headset metadata detection and cloud sync are not implemented yet.

## License

MIT. See `LICENSE`.
