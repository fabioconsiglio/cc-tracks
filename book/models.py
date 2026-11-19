from django.conf import settings
from django.db import models
from django.db.models.signals import post_save
from django.dispatch import receiver


class Route(models.Model):
    """A GPX route. owner=None means it ships with the project (shared seed)."""
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True,
                              on_delete=models.CASCADE, related_name="uploaded_routes")
    path = models.CharField(max_length=300, unique=True)  # url path to the .gpx
    name = models.CharField(max_length=200)
    region = models.CharField(max_length=50)
    region_label = models.CharField(max_length=80)
    distance_km = models.FloatField(default=0)
    elevation_gain_m = models.IntegerField(default=0)
    bbox = models.JSONField(default=list)
    polyline = models.JSONField(default=list)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.name


class Profile(models.Model):
    """Per-user look and wording of their road book."""
    THEMES = [("paper", "Paper"), ("night", "Night"), ("forest", "Forest")]
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    book_title = models.CharField(max_length=80, default="Rides & Routes")
    tagline = models.CharField(
        max_length=200, default="Quiet roads, long climbs, and the maps that find them.")
    intro = models.TextField(
        max_length=600, blank=True,
        default="My personal road book. Every ride, with the stories that belong to it.")
    theme = models.CharField(max_length=10, choices=THEMES, default="paper")
    accent = models.CharField(max_length=7, default="#b84a28")


@receiver(post_save, sender=settings.AUTH_USER_MODEL)
def make_profile(sender, instance, created, **kw):
    if created:
        Profile.objects.create(user=instance)


class UserRoute(models.Model):
    """A user's private take on a route: own name, rating, favourite, notes."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    route = models.ForeignKey(Route, on_delete=models.CASCADE)
    custom_name = models.CharField(max_length=200, blank=True)
    rating = models.PositiveSmallIntegerField(default=0)  # 0-5
    favorite = models.BooleanField(default=False)
    hidden = models.BooleanField(default=False)
    ridden_on = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True)

    class Meta:
        unique_together = [("user", "route")]


class Memory(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    route = models.ForeignKey(Route, on_delete=models.CASCADE, related_name="memories")
    text = models.TextField(blank=True)
    consumed = models.CharField(max_length=300, blank=True)  # comma separated
    date = models.DateField(null=True, blank=True)
    lat = models.FloatField(null=True, blank=True)
    lon = models.FloatField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["date", "created"]


class MemoryImage(models.Model):
    memory = models.ForeignKey(Memory, on_delete=models.CASCADE, related_name="images")
    image = models.ImageField(upload_to="memories/%Y/%m/")
