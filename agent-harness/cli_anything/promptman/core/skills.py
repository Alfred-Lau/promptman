"""Agent Skill operations over the PromptMan local API.

Symmetric with core/prompts.py; resource root is /api/skills.
"""

from __future__ import annotations

from cli_anything.promptman.core.client import PromptManClient

API_ROOT = "/api/skills"

# Fields accepted by POST /api/skills
CREATE_FIELDS = (
    "name", "template", "description", "category", "parameters",
    "examples", "tags", "libraryId", "skillId",
)
# Fields accepted by PATCH /api/skills/{id}
PATCH_FIELDS = (
    "name", "description", "category", "template", "libraryId",
    "parameters", "examples", "tags", "isCurrentVersion",
)


def list_current(client: PromptManClient, limit: int = 20) -> dict:
    limit = max(1, min(int(limit), 500))
    return client.get(f"{API_ROOT}/current", query={"limit": limit})


def search(client: PromptManClient, query: str, limit: int = 20) -> dict:
    limit = max(1, min(int(limit), 100))
    return client.get(f"{API_ROOT}/search", query={"q": query, "limit": limit})


def get(client: PromptManClient, entity_id: str) -> dict:
    return client.get(f"{API_ROOT}/{entity_id}")


def versions(client: PromptManClient, skill_id: str) -> dict:
    return client.get(f"{API_ROOT}/versions/{skill_id}")


# snake_case aliases accepted by create()/update() and normalized to API casing
_ALIASES = {
    "library_id": "libraryId",
    "skill_id": "skillId",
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


def delete_group(client: PromptManClient, skill_id: str) -> dict:
    return client.delete(f"{API_ROOT}/group/{skill_id}")


def build_create_payload(
    name: str,
    template: str,
    description: str | None = None,
    category: str | None = None,
    parameters: dict | None = None,
    examples: list[str] | None = None,
    tags: list[str] | None = None,
    library_id: str | None = None,
    skill_id: str | None = None,
) -> dict:
    """Assemble a POST body from CLI-style (snake_case) arguments."""
    body: dict = {"name": name, "template": template}
    if description is not None:
        body["description"] = description
    if category is not None:
        body["category"] = category
    if parameters is not None:
        body["parameters"] = parameters
    if examples:
        body["examples"] = examples
    if tags:
        body["tags"] = tags
    if library_id:
        body["libraryId"] = library_id
    if skill_id:
        body["skillId"] = skill_id
    return body


def build_update_payload(
    name: str | None = None,
    template: str | None = None,
    description: str | None = None,
    category: str | None = None,
    parameters: dict | None = None,
    examples: list[str] | None = None,
    tags: list[str] | None = None,
    library_id: str | None = None,
    is_current_version: bool | None = None,
) -> dict:
    """Assemble a PATCH body; empty dict means 'no valid update fields'."""
    body: dict = {}
    if name is not None:
        body["name"] = name
    if template is not None:
        body["template"] = template
    if description is not None:
        body["description"] = description
    if category is not None:
        body["category"] = category
    if parameters is not None:
        body["parameters"] = parameters
    if examples is not None:
        body["examples"] = examples
    if tags is not None:
        body["tags"] = tags
    if library_id is not None:
        body["libraryId"] = library_id
    if is_current_version is not None:
        body["isCurrentVersion"] = is_current_version
    return body


def recreate_payload(snapshot: dict, group_id: str | None = None) -> dict:
    """Build a POST body that recreates a deleted skill from its snapshot.

    The server always generates a NEW id; passing skillId keeps the version
    group intact. Only fields the POST endpoint understands are forwarded.
    """
    body: dict = {
        "name": snapshot.get("name") or "",
        "template": snapshot.get("template") or "",
    }
    for key in ("description", "category", "libraryId"):
        v = snapshot.get(key)
        if v is not None:
            body[key] = v
    if isinstance(snapshot.get("parameters"), dict):
        body["parameters"] = snapshot["parameters"]
    if isinstance(snapshot.get("examples"), list) and snapshot["examples"]:
        body["examples"] = [x for x in snapshot["examples"] if isinstance(x, str)]
    if isinstance(snapshot.get("tags"), list) and snapshot["tags"]:
        body["tags"] = [t for t in snapshot["tags"] if isinstance(t, str)]
    gid = group_id or snapshot.get("skillId")
    if gid:
        body["skillId"] = gid
    return body


def rollback_payload(snapshot: dict) -> dict:
    """Build a PATCH body restoring a skill to its pre-update snapshot."""
    body: dict = {}
    for key in ("name", "description", "category", "template", "libraryId"):
        v = snapshot.get(key)
        if v is not None:
            body[key] = v
    if isinstance(snapshot.get("parameters"), dict):
        body["parameters"] = snapshot["parameters"]
    if isinstance(snapshot.get("examples"), list):
        body["examples"] = [x for x in snapshot["examples"] if isinstance(x, str)]
    if isinstance(snapshot.get("tags"), list):
        body["tags"] = [t for t in snapshot["tags"] if isinstance(t, str)]
    return body
