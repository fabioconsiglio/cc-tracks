# Rides & Routes: your own road book

Local web app (Django + SQLite). Log in, make the book yours (title, tagline, theme, accent colour),
rename and rate routes, upload your own GPX files and attach memories to any route:
notes, what you ate and drank, photos, a pin on the map.

## Run it

```bash
python3 -m venv .venv && source .venv/bin/activate   # optional
pip install -r requirements.txt
python manage.py migrate
python manage.py import_routes      # loads the shared routes from routes.json
python manage.py runserver
```

Open http://127.0.0.1:8000, click "Start your road book" and sign up.

## Where things live

- `db.sqlite3`: accounts, routes, memories (created by `migrate`)
- `media/`: your photos and uploaded GPX files
- `routes/`: the shipped GPX files, `routes.json`: their index (`python code/generate_manifest.py` rebuilds it)
- `book/`: the Django app (models, API views, templates, static JS/CSS)

Back up your road book by copying `db.sqlite3` and `media/`.
Admin: `python manage.py createsuperuser`, then /admin/.

Map: MapLibre GL, OpenTopoMap / Esri / OSM tiles and AWS terrain tiles (needs internet).
