from django.contrib import admin
from .models import Memory, MemoryImage, Profile, Route, UserRoute

admin.site.register([Route, Profile, UserRoute, Memory, MemoryImage])
