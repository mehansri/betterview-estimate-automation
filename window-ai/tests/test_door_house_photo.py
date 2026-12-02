"""The door laid on the customer's own photo in the door builder: saved with a door line, it shows on that
door in the customer portal (through a public link scoped to the estimate), never on the estimate PDF, which
keeps to the door drawing."""

from __future__ import annotations

import io
import uuid

import pytest
from PIL import Image
from pypdf import PdfReader

from services.estimate_documents import HOUSE_PHOTO_CAPTION
from tests.test_customer_estimates import _client, _draft


@pytest.fixture()
def client(tmp_path, monkeypatch):
    from services.settings_store import clear_cache

    clear_cache()
    yield _client(tmp_path, monkeypatch)
    clear_cache()


def _jpeg() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (400, 300), (120, 140, 160)).save(out, "JPEG")
    return out.getvalue()


def test_a_saved_house_photo_shows_on_its_door_in_the_portal_only(client):
    estimate = client.post("/api/customer-estimates", json=_draft()).json()
    door_id = estimate["doors"][0]["id"]
    client.post(f"/api/customer-estimates/{estimate['id']}/photos", files={"file": ("site.jpg", _jpeg(), "image/jpeg")},
                data={"line_id": door_id, "caption": "Front of the house"})  # an ordinary site photo: not shown
    saved = client.post(f"/api/customer-estimates/{estimate['id']}/photos", files={"file": ("door.jpg", _jpeg(), "image/jpeg")},
                        data={"line_id": door_id, "caption": HOUSE_PHOTO_CAPTION}).json()
    assert client.post(f"/api/customer-estimates/{estimate['id']}/price").status_code == 200
    assert client.post(f"/api/customer-estimates/{estimate['id']}/finalize").status_code == 200
    sent = client.post(f"/api/customer-estimates/{estimate['id']}/send", json={"to": "", "portal_base_url": "https://example.test"})
    token = sent.json()["link"].rsplit("/", 1)[-1]

    view = client.get(f"/api/public/estimates/{token}").json()
    door = view["sections"]["doors"]["openings"][0]
    assert door["house_photo"] == {"id": saved["id"]}
    picture = client.get(f"/api/public/estimates/{token}/house-photos/{saved['id']}")
    assert picture.status_code == 200 and picture.content[:2] == b"\xff\xd8"
    # Only door-on-the-house pictures, and only this estimate's, through the public link.
    others = client.get(f"/api/customer-estimates/{estimate['id']}/photos").json()
    site = next(photo for photo in others if photo["caption"] != HOUSE_PHOTO_CAPTION)
    assert client.get(f"/api/public/estimates/{token}/house-photos/{site['id']}").status_code == 404
    assert client.get(f"/api/public/estimates/{token}/house-photos/{uuid.uuid4()}").status_code == 404
    assert client.get(f"/api/public/estimates/{token}/house-photos/not-a-uuid").status_code == 404

    # The PDF, the document the customer signs, shows the door drawing only.
    reader = PdfReader(io.BytesIO(client.get(f"/api/public/estimates/{token}/pdf").content))
    assert "Your door on your house" not in " ".join(page.extract_text() for page in reader.pages)
    assert (400, 300) not in {image.image.size for page in reader.pages for image in page.images}  # the saved picture's size
