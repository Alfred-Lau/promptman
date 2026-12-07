"""Prompt operations over the PromptMan local API.

All functions take a PromptManClient and return the parsed API envelope
({success:true, ...}); errors surface as client.ApiError subclasses.
"""

from __future__ import annotations

from cli_anything.promptman.core.client import PromptManClient

API_ROOT = "/api/prompts"

# Fields accepted by POST /api/prompts
CREATE_FIELDS = (
    "content", "title", "description", "category", "tags",
    "changeNotes", "libraryId", "promptId",
)
# Fields accepted by PATCH /api/prompts/{id}
PATCH_FIELDS = (
    "title", "content", "description", "category",
    "libraryId", "tags", "isCurrentVersion",
)


def list_current(client: PromptManClient, limit: int = 20) -> dict:
    limit = max(1, min(int(limit), 500))
    return client.get(f"{API_ROOT}/current", query={"limit": limit})


def search(client: PromptManClient, query: str, limit: int = 20) -> dict:
    limit = max(1, min(int(limit), 100))
    return client.get(f"{API_ROOT}/search", query={"q": query, "limit": limit})


def get(client: PromptManClient, entity_id: str) -> dict:
    return client.get(f"{API_ROOT}/{entity_id}")


def versions(client: PromptManClient, prompt_id: str) -> dict:
    return client.get(f"{API_ROOT}/versions/{prompt_id}")


# snake_case aliases accepted by create()/update() and normalized to API casing
_ALIASES = {
    "change_notes": "changeNotes",
    "library_id": "libraryId",
    "prompt_id": "promptId",
    "is_current_version": "isCurrentVersion",
}


def _normalize(fields: dict, allowed: tuple) -> dict:
    body: dict = {}
    for key, value in fields.items():
        key = _ALIASES.get(key, key)
        if key in allowed and value is not None:
            body[key] = value
    return body


def create(client: PromptManClient, **fields) -> dict:
    return client.post(API_ROOT, _normalize(fields, CREATE_FIELDS))


def update(client: PromptManClient, entity_id: str, **fields) -> dict:
    return client.patch(f"{API_ROOT}/{entity_id}", _normalize(fields, PATCH_FIELDS))


def delete(client: PromptManClient, entity_id: str) -> dict:
    return client.delete(f"{API_ROOT}/{entity_id}")


def delete_group(client: PromptManClient, prompt_id: str) -> dict:
    return client.delete(f"{API_ROOT}/group/{prompt_id}")


def build_create_payload(
    content: str,
    title: str | None = None,
    description: str | None = None,
    category: str | None = None,
    tags: list[str] | None = None,
    change_notes: str | None = None,
    library_id: str | None = None,
    prompt_id: str | None = None,
) -> dict:
    """Assemble a POST body from CLI-style (snake_case) arguments."""
    body: dict = {"content": content}
    if title:
        body["title"] = title
    if description:
        body["description"] = description
    if category:
        body["category"] = category
    if tags:
        body["tags"] = tags
    if change_notes:
        body["changeNotes"] = change_notes
    if library_id:
        body["libraryId"] = library_id
    if prompt_id:
        body["promptId"] = prompt_id
    return body


def build_update_payload(
    title: str | None = None,
    content: str | None = None,
    description: str | None = None,
    category: str | None = None,
    tags: list[str] | None = None,
    library_id: str | None = None,
    is_current_version: bool | None = None,
) -> dict:
    """Assemble a PATCH body; empty dict means 'no valid update fields'."""
    body: dict = {}
    if title is not None:
        body["title"] = title
    if content is not None:
        body["content"] = content
    if description is not None:
        body["description"] = description
    if category is not None:
        body["category"] = category
    if tags is not None:
        body["tags"] = tags
    if library_id is not None:
        body["libraryId"] = library_id
    if is_current_version is not None:
        body["isCurrentVersion"] = is_current_version
    return body


def recreate_payload(snapshot: dict, group_id: str | None = None) -> dict:
    """Build a POST body that recreates a deleted prompt from its snapshot.

    The server always generates a NEW id; passing promptId keeps the version
    group intact. Only fields the POST endpoint understands are forwarded.
    """
    body: dict = {"content": snapshot.get("content") or ""}
    for src, dst in (
        ("title", "title"),
        ("description", "description"),
        ("category", "category"),
        ("changeNotes", "changeNotes"),
        ("libraryId", "libraryId"),
    ):
        v = snapshot.get(src)
        if v:
            body[dst] = v
    if isinstance(snapshot.get("tags"), list) and snapshot["tags"]:
        body["tags"] = [t for t in snapshot["tags"] if isinstance(t, str)]
    gid = group_id or snapshot.get("promptId")
    if gid:
        body["promptId"] = gid
    return body


def rollback_payload(snapshot: dict) -> dict:
    """Build a PATCH body restoring a prompt to its pre-update snapshot."""
    body: dict = {}
    for key in ("title", "content", "description", "category", "libraryId"):
        v = snapshot.get(key)
        if v is not None:
            body[key] = v
    if isinstance(snapshot.get("tags"), list):
        body["tags"] = [t for t in snapshot["tags"] if isinstance(t, str)]
    return body
