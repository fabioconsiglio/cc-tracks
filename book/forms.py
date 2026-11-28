from django import forms
from django.contrib.auth.forms import UserCreationForm

from .models import Profile


class SignupForm(UserCreationForm):
    pass


class ProfileForm(forms.ModelForm):
    class Meta:
        model = Profile
        fields = ["book_title", "tagline", "intro", "theme", "accent"]
        widgets = {
            "accent": forms.TextInput(attrs={"type": "color"}),
            "intro": forms.Textarea(attrs={"rows": 3}),
        }
