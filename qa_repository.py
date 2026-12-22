import os
import uuid

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from bson import ObjectId
from pymongo import MongoClient, ReturnDocument
from pymongo.collection import Collection
DATABASE_NAME = "team-cmat-db"
COLLECTION_NAME = "CMAT_QAAgent_Response"

VALID_STATUSES = {
    "pending",
    "processing",
    "completed",
    "error",
}
MAX_REVIEW_ATTEMPTS = 3

def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def get_connection_string() -> str:
    value = (
        os.environ.get("CMAT_MONGODB_CONNECTION_STRING")
        or os.environ.get("MONGODB_CONNECTION_STRING")
        or os.environ.get("AZURE_COSMOS_STRING")
        or ""
    ).strip()

    if not value:
        raise RuntimeError(
            "MongoDB connection is not configured for CMAT."
        )

    return value


def get_collection() -> tuple[MongoClient, Collection]:
    client = MongoClient(
        get_connection_string(),
        serverSelectionTimeoutMS=10000,
        connectTimeoutMS=10000,
        socketTimeoutMS=20000,
    )

    collection = client[DATABASE_NAME][COLLECTION_NAME]

    return client, collection


def as_string(value: Any) -> str:
    if value is None:
        return ""

    return str(value)

def require_object_id(
    document_id: str,
) -> ObjectId:
    if not ObjectId.is_valid(
        document_id
    ):
        raise ValueError(
            "Invalid CMAT QA document ID."
        )

    return ObjectId(document_id)

def normalize_status(value: Any) -> str:
    value = as_string(value).strip().lower()

    if value in VALID_STATUSES:
        return value

    return "pending"


def normalize_responses(value: Any) -> list[dict[str, str]]:
    if not isinstance(value, list):
        return []

    output = []

    for response in value:
        if not isinstance(response, dict):
            continue

        output.append(
            {
                "label": as_string(response.get("label")),
                "value": as_string(response.get("value")),
            }
        )

    return output


def normalize_raw_response(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []

    output = []

    for item in value:
        if not isinstance(item, dict):
            continue

        output.append(
            {
                "questionNumber": as_string(
                    item.get("questionNumber")
                ),
                "question": as_string(item.get("question")),
                "responses": normalize_responses(
                    item.get("responses")
                ),
                "finalAnswer": as_string(
                    item.get("finalAnswer")
                ),
                "userComment": as_string(
                    item.get("userComment")
                ),
                "aiRecommendationOriginal": as_string(
                    item.get("aiRecommendationOriginal")
                ),
                "aiRecommendationSuggested": as_string(
                    item.get("aiRecommendationSuggested")
                ),
                "summaryChanges": as_string(
                    item.get("summaryChanges", "")
                ),
                "aiReviewRawText": as_string(
                    item.get("aiReviewRawText")
                ),
                "postqaComparison": as_string(
                    item.get("postqaComparison")
                ),
                "reviewStatus": (
                    as_string(
                        item.get("reviewStatus")
                    ).strip().lower()
                    or (
                        "completed"
                        if as_string(
                            item.get("aiReviewRawText")
                        ).strip()
                        else "pending"
                    )
                ),

                "reviewAttempts": int(
                    item.get("reviewAttempts") or 0
                ),

                "reviewError": (
                    as_string(item.get("reviewError"))
                    if item.get("reviewError")
                    else None
                ),

                "reviewStartedAt": item.get(
                    "reviewStartedAt"
                ),

                "reviewCompletedAt": item.get(
                    "reviewCompletedAt"
                ),
            }
        )

    return output

def extract_legacy_qa_items(
    session: dict[str, Any],
) -> list[dict[str, Any]]:
    qa_items = []

    for key, value in session.items():
        if not str(key).startswith("qa-"):
            continue

        if not isinstance(value, dict):
            continue

        qa_items.append(value)

    def sort_key(
        item: dict[str, Any],
    ) -> tuple[int, str]:
        value = item.get("questionNumber", "")

        try:
            return int(value), str(value)
        except (TypeError, ValueError):
            return 999999, str(value)

    qa_items.sort(key=sort_key)

    return qa_items

def save_sessions(
    payload: dict[str, Any],
    *,
    nuid: str,
) -> dict[str, Any]:
    nuid = as_string(
        nuid
    ).strip().upper()

    if not nuid:
        raise ValueError(
            "NUID is required to save "
            "CMAT QA sessions."
        )

    client = None

    try:
        client, collection = get_collection()

        saved_files = []
        document_ids = []

        for file_name, session in payload.items():
            if not isinstance(session, dict):
                session = {}

            file_name = as_string(file_name).strip()

            if not file_name:
                continue

            session_id = as_string(
                session.get("sessionId")
            ).strip()

            if not session_id:
                existing = collection.find_one(
                    {
                        "nuid": nuid,
                        "fileName": file_name,
                    },
                    sort=[
                        ("updatedAt", -1),
                    ],
                )

                session_id = (
                    as_string(
                        existing.get("sessionId")
                    )
                    if existing
                    else str(uuid.uuid4())
                )

            lookup = {
                "nuid": nuid,
                "sessionId": session_id,
                "fileName": file_name,
            }

            existing = collection.find_one(lookup) or {}
            now = utc_now()

            pre_qa_reference = session.get(
                "preQARefFileName",
                existing.get("preQARefFileName"),
            )

            if pre_qa_reference in ("", None):
                pre_qa_reference = None
            else:
                pre_qa_reference = as_string(
                    pre_qa_reference
                )
# Selected Pre-QA MongoDB document ID.
            pre_qa_ref_document_id = as_string(
                session.get(
                    "preQARefDocumentId",
                    existing.get(
                        "preQARefDocumentId",
                        ""
                    )
                )
            ).strip()

            if pre_qa_ref_document_id:
                if not ObjectId.is_valid(
                    pre_qa_ref_document_id
                ):
                    raise ValueError(
                        "Invalid Pre-QA reference document ID."
                    )

                reference = collection.find_one(
                    {
                        "_id": ObjectId(
                            pre_qa_ref_document_id
                        ),
                        "nuid": nuid,
                        "isPreQA": True,
                    },
                    {
                        "_id": 1,
                        "fileName": 1,
                    },
                )

                if reference is None:
                    raise ValueError(
                        "Selected Pre-QA reference does not "
                        "exist or is not accessible."
                    )

                if (
                    pre_qa_reference
                    and pre_qa_reference
                    != reference.get("fileName")
                ):
                    raise ValueError(
                        "Selected Pre-QA filename does not "
                        "match the reference document."
                    )

                pre_qa_reference = reference.get(
                    "fileName"
                )
            raw_response = session.get("rawResponse")

            if raw_response is None:
                raw_response = session.get("items")

            if raw_response is None:
                raw_response = extract_legacy_qa_items(
                    session
                )

            if not raw_response:
                raw_response = existing.get(
                    "rawResponse",
                    [],
                )
            normalized_items = normalize_raw_response(
                raw_response
            )
            existing_items_by_number = {
                as_string(
                    item.get("questionNumber")
                ): item

                for item in existing.get(
                    "rawResponse",
                    [],
                )

                if isinstance(item, dict)
            }

            merged_items = []

            for incoming_item in normalized_items:
                question_number = as_string(
                    incoming_item.get(
                        "questionNumber"
                    )
                )

                stored_item = (
                    existing_items_by_number.get(
                        question_number,
                        {},
                    )
                )
                # Preserve completed Post-QA comparison during routine UI saves.
                if stored_item:
                    stored_comparison = as_string(
                        stored_item.get("postqaComparison")
                    )

                    if stored_comparison:
                        incoming_item["postqaComparison"] = (
                            stored_comparison
                        )

                # Preserve Track Changes summary during routine UI saves.
                if stored_item:
                    stored_summary = as_string(
                        stored_item.get("summaryChanges")
                    )

                    incoming_summary = as_string(
                        incoming_item.get("summaryChanges")
                    )

                    if stored_summary and not incoming_summary:
                        incoming_item["summaryChanges"] = stored_summary
                # A routine UI save must not erase a review
                # already completed by the batch processor.
                if stored_item:
                    # Preserve backend-owned processing state.
                    for field in (
                        "reviewStatus",
                        "reviewAttempts",
                        "reviewError",
                        "reviewStartedAt",
                        "reviewCompletedAt",
                    ):
                        incoming_item[field] = stored_item.get(
                            field,
                            incoming_item.get(field),
                        )

                    # Preserve the batch-generated AI review.
                    if stored_item.get("aiReviewRawText"):
                        incoming_item["aiReviewRawText"] = (
                            stored_item.get("aiReviewRawText", "")
                        )

                        incoming_item["aiRecommendationOriginal"] = (
                            stored_item.get(
                                "aiRecommendationOriginal",
                                "",
                            )
                        )

                        incoming_item["aiRecommendationSuggested"] = (
                            stored_item.get(
                                "aiRecommendationSuggested",
                                "",
                            )
                        )

                merged_items.append(
                    incoming_item
                )

            normalized_items = merged_items
            is_pre_qa = bool(
                session.get(
                    "isPreQA",
                    session.get(
                        "__preQaTag",
                        existing.get("isPreQA", False),
                    ),
                )
            )

            is_post_qa = (
                is_pre_qa is False
                and bool(pre_qa_ref_document_id)
            )

            if is_post_qa:
                completed_count = sum(
                    1
                    for item in normalized_items
                    if as_string(
                        item.get("postqaComparison")
                    ).strip()
                )

                failed_count = (
                    len(normalized_items) - completed_count
                )
            else:
                completed_count = sum(
                    1
                    for item in normalized_items
                    if item.get("reviewStatus") == "completed"
                )

                failed_count = sum(
                    1
                    for item in normalized_items
                    if item.get("reviewStatus") == "error"
                )

            existing_status = as_string(
                existing.get("status")
            ).strip().lower()

            if existing_status == "processing":
                document_status = "processing"

            elif (
                normalized_items
                and completed_count == len(normalized_items)
            ):
                document_status = "completed"

            elif existing_status == "error":
                document_status = "error"

            else:
                document_status = "pending"
            update_fields = {
                "sessionId": session_id,

                "nuid": nuid,

                "fileName": file_name,

                "extension": Path(
                    file_name
                ).suffix.lower(),

                "isPreQA": bool(
                    session.get(
                        "isPreQA",
                        session.get(
                            "__preQaTag",
                            existing.get(
                                "isPreQA",
                                False,
                            ),
                        ),
                    )
                ),

                "preQARefFileName":
                    pre_qa_reference,

                "preQARefDocumentId":
                    pre_qa_ref_document_id or None,

                "updatedAt": now,

                "status": document_status,

                "processingStartedAt":
                    existing.get(
                        "processingStartedAt"
                    ),

                "processingCompletedAt":
                    existing.get(
                        "processingCompletedAt"
                    ),

                "processingError":
                    existing.get(
                        "processingError"
                    ),

                "processedQuestionCount":
                    completed_count,

                "failedQuestionCount":
                    failed_count,

                "totalQuestionCount":
                    len(normalized_items),

                "rawResponse":
                    normalized_items,
            }

            result = collection.update_one(
                lookup,
                {
                    "$set": update_fields,
                    "$setOnInsert": {
                        "uploadedAt": now,
                    },
                },
                upsert=True,
            )

            saved_document = collection.find_one(
                lookup,
                {"_id": 1},
            )

            saved_files.append(file_name)

            if saved_document:
                document_ids.append(
                    str(saved_document["_id"])
                )
            elif result.upserted_id:
                document_ids.append(
                    str(result.upserted_id)
                )

        return {
            "ok": True,
            "saved": saved_files,
            "documentIds": document_ids,
            "database": DATABASE_NAME,
            "collection": COLLECTION_NAME,
        }

    finally:
        if client is not None:
            client.close()

def load_sessions(
    *,
    nuid: str,
) -> dict[str, Any]:
    nuid = as_string(
        nuid
    ).strip().upper()

    if not nuid:
        raise ValueError(
            "NUID is required to load "
            "CMAT QA sessions."
        )

    client = None

    try:
        client, collection = get_collection()

        sessions: dict[str, Any] = {}

        for item in collection.find(
            {
                "nuid": nuid,
            }
        ).sort(
            "updatedAt",
            -1,
        ):
            file_name = item.get(
                "fileName"
            )

            if not file_name:
                continue

            session: dict[str, Any] = {
                "__preQaTag": bool(
                    item.get(
                        "isPreQA",
                        False,
                    )
                ),

                "__sessionId": as_string(
                    item.get(
                        "sessionId"
                    )
                ),

                "__documentId": str(
                    item.get("_id")
                ),

                "__preQaRefFileName":
                    item.get(
                        "preQARefFileName"
                    ),
                "__preQaRefDocumentId":
                    as_string(
                        item.get(
                            "preQARefDocumentId"
                        )
                    ),
                "__status": as_string(
                    item.get("status")
                ),

                "__processedQuestionCount":
                    int(
                        item.get(
                            "processedQuestionCount"
                        )
                        or 0
                    ),

                "__failedQuestionCount":
                    int(
                        item.get(
                            "failedQuestionCount"
                        )
                        or 0
                    ),

                "__totalQuestionCount":
                    int(
                        item.get(
                            "totalQuestionCount"
                        )
                        or 0
                    ),

                "__processingError":
                    item.get(
                        "processingError"
                    ),
            }

            raw_response = item.get(
                "rawResponse",
                [],
            )

            if not isinstance(
                raw_response,
                list,
            ):
                raw_response = []

            for index, qa_item in enumerate(
                raw_response,
                start=1,
            ):
                if not isinstance(
                    qa_item,
                    dict,
                ):
                    continue

                question_number = as_string(
                    qa_item.get(
                        "questionNumber"
                    )
                )

                key = (
                    f"qa-{question_number}"
                    if question_number
                    else f"qa-{index}"
                )

                session[key] = qa_item

            if file_name not in sessions:
                sessions[file_name] = session

        return sessions

    finally:
        if client is not None:
            client.close()

def delete_session(
    file_name: str,
    *,
    nuid: str,
) -> bool:
    nuid = as_string(
        nuid
    ).strip().upper()

    if not nuid:
        raise ValueError(
            "NUID is required to delete "
            "a CMAT QA session."
        )

    client = None

    try:
        client, collection = get_collection()

        matches = list(
            collection.find(
                {
                    "nuid": nuid,
                    "fileName": file_name,
                },
                {
                    "_id": 1,
                },
            ).limit(2)
        )

        if len(matches) > 1:
            raise ValueError(
                "Multiple QA documents have this filename. "
                "Delete by document ID instead."
            )

        if not matches:
            return False

        result = collection.delete_one(
            {
                "_id": matches[0]["_id"],
                "nuid": nuid,
            }
        )

        return result.deleted_count > 0

    finally:
        if client is not None:
            client.close()
def get_job(
    document_id: str,
    *,
    nuid: str,
) -> dict[str, Any] | None:
    object_id = require_object_id(
        document_id
    )

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError(
            "NUID is required to load "
            "a CMAT QA job."
        )

    client = None

    try:
        client, collection = get_collection()

        return collection.find_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
            }
        )

    finally:
        if client is not None:
            client.close()
def get_pre_qa_reference(
    document_id: str,
    *,
    nuid: str,
) -> dict[str, Any] | None:

    object_id = require_object_id(
        document_id
    )

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError(
            "NUID is required to retrieve "
            "a Pre-QA reference."
        )

    client = None

    try:
        client, collection = get_collection()

        reference = collection.find_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
                "isPreQA": True,
            }
        )

        return reference

    finally:
        if client is not None:
            client.close()
def claim_job(
    document_id: str,
    nuid: str,
) -> dict[str, Any] | None:
    object_id = require_object_id(
        document_id
    )

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError(
            "NUID is required to claim "
            "a CMAT QA job."
        )

    client = None

    try:
        client, collection = get_collection()
        now = utc_now()

        return collection.find_one_and_update(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
                "status": {
                    "$in": [
                        "pending",
                        "error",
                    ]
                },
            },
            {
                "$set": {
                    "status": "processing",
                    "processingStartedAt": now,
                    "processingCompletedAt": None,
                    "processingError": None,
                    "updatedAt": now,
                }
            },
            return_document=ReturnDocument.AFTER,
        )

    finally:
        if client is not None:
            client.close()

def mark_question_processing(
    document_id: str,
    question_number: str,
    nuid: str,
) -> bool:
    object_id = require_object_id(
        document_id
    )

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError(
            "NUID is required to update "
            "a CMAT QA question."
        )

    client = None

    try:
        client, collection = get_collection()
        now = utc_now()

        result = collection.update_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
                "rawResponse": {
                    "$elemMatch": {
                        "questionNumber": as_string(
                            question_number
                        ),
                        "reviewStatus": {
                            "$ne": "completed",
                        },
                        "reviewAttempts": {
                            "$lt":
                                MAX_REVIEW_ATTEMPTS,
                        },
                    }
                },
            },
            {
                "$set": {
                    "rawResponse.$.reviewStatus":
                        "processing",
                    "rawResponse.$.reviewError":
                        None,
                    "rawResponse.$.reviewStartedAt":
                        now,
                    "rawResponse.$.reviewCompletedAt":
                        None,
                    "updatedAt":
                        now,
                },
                "$inc": {
                    "rawResponse.$.reviewAttempts":
                        1,
                },
            },
        )

        return result.modified_count > 0

    finally:
        if client is not None:
            client.close()

def save_question_review(
    document_id: str,
    question_number: str,
    nuid: str,
    ai_review_raw_text: str,
    ai_recommendation_original: str,
    ai_recommendation_suggested: str,
) -> bool:
    object_id = require_object_id(
        document_id
    )

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError(
            "NUID is required to save "
            "a CMAT QA review."
        )

    client = None

    try:
        client, collection = get_collection()
        now = utc_now()

        result = collection.update_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
                "rawResponse.questionNumber":
                    as_string(
                        question_number
                    ),
            },
            {
                "$set": {
                    "rawResponse.$.reviewStatus":
                        "completed",
                    "rawResponse.$.reviewError":
                        None,
                    "rawResponse.$.reviewCompletedAt":
                        now,
                    "rawResponse.$.aiReviewRawText":
                        as_string(
                            ai_review_raw_text
                        ),
                    "rawResponse.$.aiRecommendationOriginal":
                        as_string(
                            ai_recommendation_original
                        ),
                    "rawResponse.$.aiRecommendationSuggested":
                        as_string(
                            ai_recommendation_suggested
                        ),
                    "updatedAt":
                        now,
                }
            },
        )

        return result.modified_count > 0

    finally:
        if client is not None:
            client.close()

def save_summary_changes(
    document_id: str,
    question_number: str,
    summary: str,
    nuid: str,
) -> bool:

    object_id = require_object_id(document_id)

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError("NUID is required.")

    client = None

    try:
        client, collection = get_collection()

        result = collection.update_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
                "rawResponse.questionNumber":
                    as_string(question_number),
            },
            {
                "$set": {
                    "rawResponse.$.summaryChanges":
                        as_string(summary),
                    "updatedAt": utc_now(),
                }
            },
        )

        return result.matched_count > 0

    finally:
        if client is not None:
            client.close()

def mark_question_error(
    document_id: str,
    question_number: str,
    error_message: str,
    nuid: str,
) -> bool:
    object_id = require_object_id(
        document_id
    )

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError(
            "NUID is required to record "
            "a CMAT QA question error."
        )

    client = None

    try:
        client, collection = get_collection()
        now = utc_now()

        result = collection.update_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
                "rawResponse.questionNumber":
                    as_string(
                        question_number
                    ),
            },
            {
                "$set": {
                    "rawResponse.$.reviewStatus":
                        "error",
                    "rawResponse.$.reviewError":
                        as_string(
                            error_message
                        )[:2000],
                    "rawResponse.$.reviewCompletedAt":
                        now,
                    "updatedAt":
                        now,
                }
            },
        )

        return result.modified_count > 0

    finally:
        if client is not None:
            client.close()
            
def save_postqa_comparison(
    document_id: str,
    question_number: str,
    comparison_result: str,
    nuid: str,
) -> bool:
    object_id = require_object_id(document_id)

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError(
            "NUID is required."
        )

    client = None

    try:
        client, collection = get_collection()

        now = utc_now()

        result = collection.update_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
                "isPreQA": False,
                "preQARefDocumentId": {
                    "$nin": [None, ""],
                },
                "rawResponse.questionNumber":
                    as_string(question_number),
            },
            {
                "$set": {
                    "rawResponse.$.postqaComparison":
                        as_string(comparison_result),
                    "updatedAt": now,
                }
            },
        )

        return result.matched_count > 0

    finally:
        if client is not None:
            client.close()
def finish_job(
    document_id: str,
    nuid: str,
) -> dict[str, Any]:
    object_id = require_object_id(
        document_id
    )

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError(
            "NUID is required to finish "
            "a CMAT QA job."
        )

    client = None

    try:
        client, collection = get_collection()

        job = collection.find_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
            }
        )

        if not job:
            raise ValueError(
                "CMAT QA job was not found."
            )

        items = job.get(
            "rawResponse",
            [],
        )

        completed_count = sum(
            1
            for item in items
            if item.get(
                "reviewStatus"
            ) == "completed"
        )

        failed_count = sum(
            1
            for item in items
            if item.get(
                "reviewStatus"
            ) == "error"
        )

        retryable_count = sum(
            1
            for item in items
            if (
                item.get(
                    "reviewStatus"
                ) != "completed"
                and int(
                    item.get(
                        "reviewAttempts"
                    )
                    or 0
                )
                < MAX_REVIEW_ATTEMPTS
            )
        )

        if not items:
            final_status = "pending"
            error_summary = (
                "Waiting for extracted "
                "QA questions."
            )

        elif completed_count == len(items):
            final_status = "completed"
            error_summary = None

        elif retryable_count > 0:
            final_status = "error"
            error_summary = (
                f"{retryable_count} question(s) "
                "can be retried."
            )

        else:
            final_status = "error"
            error_summary = (
                f"{failed_count} question(s) "
                f"failed after "
                f"{MAX_REVIEW_ATTEMPTS} attempts."
            )

        now = utc_now()

        collection.update_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
            },
            {
                "$set": {
                    "status":
                        final_status,
                    "processedQuestionCount":
                        completed_count,
                    "failedQuestionCount":
                        failed_count,
                    "totalQuestionCount":
                        len(items),
                    "processingCompletedAt":
                        now,
                    "processingError":
                        error_summary,
                    "updatedAt":
                        now,
                }
            },
        )

        updated_job = collection.find_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
            }
        )

        if updated_job is None:
            raise ValueError(
                "CMAT QA job could not be reloaded."
            )

        return updated_job

    finally:
        if client is not None:
            client.close()
def finish_postqa_job(
    document_id: str,
    nuid: str,
) -> dict[str, Any]:

    object_id = require_object_id(document_id)

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError(
            "NUID is required."
        )

    client = None

    try:
        client, collection = get_collection()

        job = collection.find_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
                "isPreQA": False,
                "preQARefDocumentId": {
                    "$nin": [None, ""],
                },
            }
        )

        if not job:
            raise ValueError(
                "Post-QA job was not found."
            )

        items = [
            item
            for item in job.get("rawResponse", [])
            if isinstance(item, dict)
        ]

        completed_count = sum(
            1
            for item in items
            if as_string(
                item.get("postqaComparison")
            ).strip()
        )

        failed_count = (
            len(items) - completed_count
        )

        if not items:
            final_status = "pending"
            error_summary = (
                "Waiting for extracted questions."
            )

        elif failed_count == 0:
            final_status = "completed"
            error_summary = None

        else:
            final_status = "error"
            error_summary = (
                f"{failed_count} Post-QA "
                "comparison(s) incomplete."
            )

        now = utc_now()

        collection.update_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
            },
            {
                "$set": {
                    "status": final_status,
                    "processedQuestionCount":
                        completed_count,
                    "failedQuestionCount":
                        failed_count,
                    "totalQuestionCount":
                        len(items),
                    "processingCompletedAt": now,
                    "processingError":
                        error_summary,
                    "updatedAt": now,
                }
            },
        )

        return collection.find_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
            }
        )

    finally:
        if client is not None:
            client.close()
def mark_job_error(
    document_id: str,
    error_message: str,
    nuid: str,
) -> None:
    object_id = require_object_id(
        document_id
    )

    normalized_nuid = as_string(
        nuid
    ).strip().upper()

    if not normalized_nuid:
        raise ValueError(
            "NUID is required to record "
            "a CMAT QA job error."
        )

    client = None

    try:
        client, collection = get_collection()
        now = utc_now()

        collection.update_one(
            {
                "_id": object_id,
                "nuid": normalized_nuid,
            },
            {
                "$set": {
                    "status": "error",
                    "processingCompletedAt":
                        now,
                    "processingError":
                        as_string(
                            error_message
                        )[:2000],
                    "updatedAt":
                        now,
                }
            },
        )

    finally:
        if client is not None:
            client.close()