import json
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand

from book.models import Route


class Command(BaseCommand):
    help = "Load the shared seed routes from routes.json (safe to re-run)."

    def handle(self, *args, **opts):
        data = json.loads((Path(settings.BASE_DIR) / "routes.json").read_text(encoding="utf-8"))
        n = 0
        for r in data["routes"]:
            Route.objects.update_or_create(
                path=r["path"], defaults=dict(
                    owner=None, name=r["name"], region=r["region"],
                    region_label=r["region_label"], distance_km=r["distance_km"],
                    elevation_gain_m=r["elevation_gain_m"], bbox=r["bbox"],
                    polyline=r["polyline"]))
            n += 1
        self.stdout.write(self.style.SUCCESS(f"{n} routes imported"))
