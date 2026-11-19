import json
import sys
import uuid
from datetime import date
from pathlib import Path

from django.conf import settings
from django.contrib import messages
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.core.files.storage import default_storage
from django.db.models import Count, Q
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_http_methods

from .forms import ProfileForm, SignupForm
from .models import Memory, MemoryImage, Profile, Route, UserRoute

# Reuse the GPX parser that already builds routes.json
sys.path.insert(0, str(settings.BASE_DIR / "code"))
import generate_manifest as gm  # noqa: E402

MAX_IMAGES = 12


def _profile(user):
    if user.is_authenticated:
        return Profile.objects.get_or_create(user=user)[0]
    return Profile()  # defaults


def home(request):
    return render(request, "book/index.html", {"profile": _profile(request.user)})


def signup(request):
    form = SignupForm(request.POST or None)
    if request.method == "POST" and form.is_valid():
        user = form.save()
        login(request, user)
        messages.success(request, "Welcome! Your road book is ready. Make it yours in Settings.")
        return redirect("home")
    return render(request, "registration/signup.html", {"form": form})


@login_required
def settings_view(request):
    form = ProfileForm(request.POST or None, instance=_profile(request.user))
    if request.method == "POST" and form.is_valid():
        form.save()
        messages.success(request, "Saved.")
        return redirect("home")
    return render(request, "book/settings.html", {"form": form, "profile": _profile(request.user)})


# ---------- JSON API ----------

def _auth(request):
    if not request.user.is_authenticated:
        return JsonResponse({"error": "login required"}, status=401)


def _route_json(r, ur, mem_count):
    return {
        "id": r.id, "path": r.path, "href": "/" + r.path,
        "name": (ur.custom_name if ur and ur.custom_name else r.name), "base_name": r.name,
        "region": r.region, "region_label": r.region_label,
        "distance_km": r.distance_km, "elevation_gain_m": r.elevation_gain_m,
        "bbox": r.bbox, "polyline": r.polyline, "mine": r.owner_id is not None,
        "rating": ur.rating if ur else 0, "favorite": ur.favorite if ur else False,
        "hidden": ur.hidden if ur else False, "notes": ur.notes if ur else "",
        "ridden_on": ur.ridden_on.isoformat() if ur and ur.ridden_on else None,
        "memory_count": mem_count,
    }


def _mem_json(m):
    return {
        "id": m.id, "text": m.text,
        "consumed": [c for c in m.consumed.split(",") if c.strip()],
        "date": m.date.isoformat() if m.date else None, "lat": m.lat, "lon": m.lon,
        "images": [{"id": i.id, "url": i.image.url} for i in m.images.all()],
    }


def api_routes(request):
    u = request.user
    if u.is_authenticated:
        routes = Route.objects.filter(Q(owner=None) | Q(owner=u))
        urs = {x.route_id: x for x in UserRoute.objects.filter(user=u)}
        counts = dict(Memory.objects.filter(user=u).values_list("route").annotate(n=Count("id")))
    else:
        routes, urs, counts = Route.objects.filter(owner=None), {}, {}
    return JsonResponse({"authenticated": u.is_authenticated, "routes": [
        _route_json(r, urs.get(r.id), counts.get(r.id, 0)) for r in routes]})


def _visible_route(request, pk):
    return get_object_or_404(Route.objects.filter(Q(owner=None) | Q(owner=request.user)), pk=pk)


def _body(request):
    try:
        return json.loads(request.body or b"{}")
    except ValueError:
        return {}


@require_http_methods(["PATCH"])
def api_route_patch(request, pk):
    if (resp := _auth(request)):
        return resp
    route, d = _visible_route(request, pk), _body(request)
    ur, _ = UserRoute.objects.get_or_create(user=request.user, route=route)
    if "custom_name" in d:
        ur.custom_name = str(d["custom_name"])[:200].strip()
    if "rating" in d:
        ur.rating = max(0, min(5, int(d["rating"] or 0)))
    if "favorite" in d:
        ur.favorite = bool(d["favorite"])
    if "hidden" in d:
        ur.hidden = bool(d["hidden"])
    if "notes" in d:
        ur.notes = str(d["notes"])[:5000]
    if "ridden_on" in d:
        try:
            ur.ridden_on = date.fromisoformat(d["ridden_on"]) if d["ridden_on"] else None
        except ValueError:
            return JsonResponse({"error": "bad date"}, status=400)
    ur.save()
    n = Memory.objects.filter(user=request.user, route=route).count()
    return JsonResponse(_route_json(route, ur, n))


@require_http_methods(["DELETE"])
def api_route_delete(request, pk):
    if (resp := _auth(request)):
        return resp
    route = get_object_or_404(Route, pk=pk, owner=request.user)  # only own uploads
    route.delete()
    return JsonResponse({"ok": True})


@require_http_methods(["POST"])
def api_route_upload(request):
    if (resp := _auth(request)):
        return resp
    f = request.FILES.get("gpx")
    if not f or not f.name.lower().endswith(".gpx"):
        return JsonResponse({"error": "Pick a .gpx file"}, status=400)
    rel = default_storage.save(f"gpx/{uuid.uuid4().hex}.gpx", f)
    gpx_name, dist, gain, pts = gm.parse_gpx(Path(default_storage.path(rel)))
    if not pts:
        default_storage.delete(rel)
        return JsonResponse({"error": "No track points found in that file"}, status=400)
    name = request.POST.get("name", "").strip() or gpx_name or gm.name_from_filename(
        f.name.rsplit(".", 1)[0])
    r = Route.objects.create(
        owner=request.user, path="media/" + rel, name=name[:200], region="mine",
        region_label="My routes", distance_km=round(dist / 1000, 1), elevation_gain_m=gain,
        bbox=gm.compute_bbox(pts), polyline=gm.simplify_pts(pts))
    return JsonResponse(_route_json(r, None, 0), status=201)


def _apply_memory(request, m):
    p = request.POST
    m.text = p.get("text", "").strip()[:5000]
    m.consumed = ",".join(c.strip() for c in p.get("consumed", "").split(",") if c.strip())[:300]
    try:
        m.date = date.fromisoformat(p["date"]) if p.get("date") else None
    except ValueError:
        m.date = None
    for k in ("lat", "lon"):
        try:
            setattr(m, k, float(p[k]) if p.get(k) not in (None, "") else None)
        except ValueError:
            setattr(m, k, None)
    m.save()
    for f in request.FILES.getlist("images")[: max(0, MAX_IMAGES - m.images.count())]:
        if f.content_type.startswith("image/"):
            MemoryImage.objects.create(memory=m, image=f)


@require_http_methods(["GET", "POST"])
def api_memories(request, pk):
    if (resp := _auth(request)):
        return resp
    route = _visible_route(request, pk)
    if request.method == "POST":
        m = Memory(user=request.user, route=route)
        _apply_memory(request, m)
        if not (m.text or m.consumed or m.images.exists()):
            m.delete()
            return JsonResponse({"error": "Write something, add a bite or a photo"}, status=400)
        return JsonResponse(_mem_json(m), status=201)
    qs = Memory.objects.filter(user=request.user, route=route).prefetch_related("images")
    return JsonResponse({"memories": [_mem_json(m) for m in qs]})


@require_http_methods(["POST", "DELETE"])
def api_memory(request, pk):
    """POST = edit (multipart, like create). DELETE = remove memory and its photos."""
    if (resp := _auth(request)):
        return resp
    m = get_object_or_404(Memory, pk=pk, user=request.user)
    if request.method == "DELETE":
        for i in m.images.all():
            i.image.delete(save=False)
        m.delete()
        return JsonResponse({"ok": True})
    _apply_memory(request, m)
    return JsonResponse(_mem_json(m))


@require_http_methods(["DELETE"])
def api_image(request, pk):
    if (resp := _auth(request)):
        return resp
    img = get_object_or_404(MemoryImage, pk=pk, memory__user=request.user)
    img.image.delete(save=False)
    img.delete()
    return JsonResponse({"ok": True})
