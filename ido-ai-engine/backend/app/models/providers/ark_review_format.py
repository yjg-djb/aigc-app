"""Versioned review formats; local validation retains all semantic bounds."""

from pydantic import JsonValue

from app.models.providers.ark_contract import (
    ArkDesignReview,
    ArkModelDisplayReview,
    ArkReview,
    ArkStructuredTryOnReview,
    ArkTryOnReview,
    ArkVehicleTransferReview,
    ArkWearableReview,
)


def structured_review_type(review: type[ArkReview]) -> type[ArkReview]:
    return ArkStructuredTryOnReview if review is ArkTryOnReview else review


def review_response_format(review: type[ArkReview]) -> dict[str, JsonValue]:
    """Use a small wire-schema subset and inline owned, nonrecursive references.

    Number/string/list bounds remain in the prompt and Pydantic parser. The
    provider constrains structure; it never replaces local quality validation.
    No user text is used to build the schema. Unknown schema constructs fail
    preparation before an allowance is spent, rather than silently disappearing.
    """
    review = structured_review_type(review)
    source: dict[str, JsonValue] = review.model_json_schema()
    definitions = source.get("$defs", {})
    if not isinstance(definitions, dict):
        raise ValueError("invalid owned review definitions")

    def shape(node: JsonValue, depth: int = 0) -> dict[str, JsonValue]:
        if not isinstance(node, dict) or depth > 12:
            raise ValueError("invalid owned review schema")
        known = {
            "$defs",
            "$ref",
            "type",
            "properties",
            "required",
            "additionalProperties",
            "items",
            "enum",
            "title",
            "description",
            "minimum",
            "maximum",
            "pattern",
            "minLength",
            "maxLength",
            "minItems",
            "maxItems",
        }
        if set(node) - known:
            raise ValueError("unsupported owned review constraint")
        ref = node.get("$ref")
        if ref is not None:
            if not isinstance(ref, str) or not ref.startswith("#/$defs/"):
                raise ValueError("review schema references must be local")
            if set(node) != {"$ref"}:
                raise ValueError("review reference siblings require explicit handling")
            return shape(definitions.get(ref.removeprefix("#/$defs/")), depth + 1)
        kind = node.get("type")
        result: dict[str, JsonValue] = {}
        if kind == "object":
            properties = node.get("properties")
            if not isinstance(properties, dict) or node.get("additionalProperties") is not False:
                raise ValueError("review objects must have closed properties")
            result.update(
                type="object",
                properties={name: shape(value, depth + 1) for name, value in properties.items()},
                required=list(properties),
                additionalProperties=False,
            )
        elif kind == "array":
            result.update(type="array", items=shape(node.get("items"), depth + 1))
        elif kind in ("string", "number", "integer", "boolean"):
            result["type"] = kind
            if "enum" in node:
                result["enum"] = node["enum"]
        else:
            raise ValueError("unsupported owned review type")
        return result

    return {
        "type": "json_schema",
        "json_schema": {"name": review.__name__, "strict": True, "schema": shape(source)},
    }


def review_format_policy(
    *, include_vehicle: bool = False, include_wearable: bool = False
) -> dict[str, JsonValue]:
    reviews: tuple[type[ArkReview], ...] = (
        ArkReview, ArkDesignReview, ArkModelDisplayReview, ArkStructuredTryOnReview
    )
    if include_vehicle:
        reviews += (ArkVehicleTransferReview,)
    if include_wearable:
        reviews += (ArkWearableReview,)
    return {
        review.__name__: {
            "response_format": review_response_format(review),
            "validation_schema": review.model_json_schema(),
        }
        for review in reviews
    }
