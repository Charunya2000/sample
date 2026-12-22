import re
import time

from concurrent.futures import (
    ThreadPoolExecutor,
    as_completed,
)
import time
from typing import Any, Callable

from app.cmat.qa_repository import save_summary_changes

from app.cmat.qa_repository import (
    MAX_REVIEW_ATTEMPTS,
    claim_job,
    finish_job,
    finish_postqa_job,
    get_pre_qa_reference,
    mark_job_error,
    mark_question_error,
    mark_question_processing,
    save_postqa_comparison,
    save_question_review,
)

MAX_CONCURRENT_REVIEWS = 1

RETRY_DELAYS_SECONDS = [
    2,
    5,
    10,
]

def normalize_question_for_matching(
    question: str,
) -> str:
    return " ".join(
        str(question or "").split()
    )

def get_question_response_text(
    item: dict,
) -> str:
    responses = item.get("responses") or []

    if not isinstance(responses, list):
        return ""

    return "\n".join(
        str(response.get("value") or "")
        for response in responses
        if isinstance(response, dict)
    )
def combine_response_text(
    item: dict[str, Any],
) -> str:
    values = []

    for response in item.get(
        "responses",
        [],
    ):
        if not isinstance(
            response,
            dict,
        ):
            continue

        value = str(
            response.get("value")
            or ""
        ).strip()

        if value:
            values.append(value)

    return "\n\n".join(values)


def extract_suggested_revision(
    review_text: str,
) -> str:
    match = re.search(
        r"(?:^|\n)\s*"
        r"(?:#+\s*)?"
        r"5[\.\)]\s*"
        r"\*\*Suggested revision\*\*"
        r"\s*:?\s*"
        r"(.*?)"
        r"(?="
        r"\n\s*(?:#+\s*)?"
        r"6[\.\)]\s*"
        r"\*\*Final action\*\*"
        r"|\Z"
        r")",
        review_text or "",
        flags=(
            re.IGNORECASE
            | re.DOTALL
        ),
    )

    return (
        match.group(1).strip()
        if match
        else ""
    )


def process_one_question(
    document_id: str,
    nuid: str,
    item: dict[str, Any],
    review_callable: Callable[
        [dict[str, Any]],
        str,
    ],
    provider: str,
) -> dict[str, Any]:

    question_number = str(
        item.get("questionNumber") or ""
    )

    if item.get("reviewStatus") == "completed":
        return {
            "questionNumber": question_number,
            "status": "skipped",
        }

    attempts_used = int(
        item.get("reviewAttempts") or 0
    )

    response_text = combine_response_text(item)

    last_error = None

    while attempts_used < MAX_REVIEW_ATTEMPTS:

        claimed = mark_question_processing(
            document_id,
            question_number,
            nuid,
        )

        if not claimed:
            return {
                "questionNumber": question_number,
                "status": "not-claimed",
            }

        attempts_used += 1

        try:
            print(
                "[CMAT DEBUG][AI REQUEST]",
                {
                    "documentId": document_id,
                    "questionNumber": question_number,
                    "questionPreview": str(
                        item.get("question") or ""
                    )[:150],
                    "responsePreview": response_text[:150],
                    "attempt": attempts_used,
                },
            )

            print(
                "[CMAT QA][REVIEW INPUT]",
                {
                    "documentId": document_id,
                    "questionNumber": question_number,
                    "questionLength": len(
                        str(item.get("question") or "")
                    ),
                    "responseLength": len(response_text),
                    "hasResponse": bool(response_text.strip()),
                    "provider": provider,
                },
                flush=True,
            )

            review_text = review_callable(
                {
                    "question": str(
                        item.get("question") or ""
                    ),
                    "qaReview": response_text,
                    "rawText": response_text,
                    "provider": provider,
                }
            )

            print(
                "[CMAT DEBUG][AI RESULT]",
                {
                    "documentId": document_id,
                    "questionNumber": question_number,
                    "reviewPreview": str(
                        review_text or ""
                    )[:300],
                },
            )

            print(
                "[CMAT DEBUG][AI RESPONSE]",
                {
                    "questionNumber": question_number,
                    "responseType": type(
                        review_text
                    ).__name__,
                    "reviewLength": len(
                        str(review_text or "")
                    ),
                    "reviewPreview": str(
                        review_text or ""
                    )[:300],
                },
            )

            review_value = str(
                review_text or ""
            ).strip()

            invalid_markers = [
                "no response generated from the assistant",
                "your request could not be processed",
                "please try again or rephrase",
                "{contextsection}",
                "could not load review",
            ]

            matched_markers = [
                marker
                for marker in invalid_markers
                if marker in review_value.lower()
            ]

            print(
                "[CMAT DEBUG][REVIEW VALIDATION]",
                {
                    "documentId": document_id,
                    "questionNumber": question_number,
                    "attempt": attempts_used,
                    "maxAttempts": MAX_REVIEW_ATTEMPTS,
                    "responseLength": len(review_value),
                    "isEmpty": not bool(review_value),
                    "invalidMarkers": matched_markers,
                    "wouldFailValidation": (
                        not bool(review_value)
                        or bool(matched_markers)
                    ),
                },
            )

            if not isinstance(review_text, str):
                raise ValueError(
                    "AI review returned a non-text response."
                )

            if not review_value:
                raise ValueError(
                    "AI review returned an empty response."
                )

            if matched_markers:
                raise ValueError(
                    "AI review returned an invalid response: "
                    + ", ".join(matched_markers)
                )

            suggested_revision = extract_suggested_revision(
                review_text
            )

            print(
                "[CMAT DEBUG][SUGGESTED REVISION]",
                {
                    "documentId": document_id,
                    "questionNumber": question_number,
                    "reviewLength": len(review_text),
                    "suggestedLength": len(suggested_revision),
                    "hasSuggestedRevision": bool(
                        suggested_revision
                    ),
                },
            )

            # Generate Track Changes summary.
            from app.cmat.router import generate_track_changes
            summary_changes = ""

            original = response_text.strip()
            suggested = suggested_revision.strip()

            if original and suggested:

                if original == suggested:
                    summary_changes = "No changes"

                else:
                    try:
                        summary_changes = str(
                            generate_track_changes(
                                original=original,
                                suggested=suggested,
                                provider=provider,
                            )
                            or ""
                        ).strip()

                        if not summary_changes:
                            print(
                                "[CMAT TRACK CHANGES][WARNING]",
                                {
                                    "documentId": document_id,
                                    "questionNumber": question_number,
                                    "message": "Empty summary returned.",
                                },
                                flush=True,
                            )

                    except Exception as exc:
                        print(
                            "[CMAT TRACK CHANGES][ERROR]",
                            {
                                "documentId": document_id,
                                "questionNumber": question_number,
                                "errorType": type(exc).__name__,
                                "error": str(exc)[:300],
                            },
                            flush=True,
                        )

            print(
                "[CMAT DEBUG][TRACK CHANGES]",
                {
                    "documentId": document_id,
                    "questionNumber": question_number,
                    "originalLength": len(original),
                    "suggestedLength": len(suggested),
                    "summaryLength": len(summary_changes),
                    "hasSummary": bool(summary_changes),
                },
                flush=True,
            )

            # Save the AI review and recommendations.
            print(
                "[CMAT DEBUG][MONGODB REVIEW SAVE]",
                {
                    "documentId": document_id,
                    "questionNumber": question_number,
                    "reviewLength": len(
                        str(review_text or "")
                    ),
                },
            )

            saved_review = save_question_review(
                document_id,
                question_number,
                nuid,
                review_text,
                response_text,
                suggested_revision,
            )

            if not saved_review:
                raise RuntimeError(
                    "Failed to save QA review for "
                    f"question {question_number}."
                )

            # Save Track Changes summary separately.
            if summary_changes:

                saved_summary = save_summary_changes(
                    document_id=document_id,
                    question_number=question_number,
                    summary=summary_changes,
                    nuid=nuid,
                )

                if not saved_summary:
                    print(
                        "[CMAT TRACK CHANGES][WARNING]",
                        {
                            "documentId": document_id,
                            "questionNumber": question_number,
                            "message": "Failed to save summaryChanges.",
                        },
                        flush=True,
                    )

            return {
                "questionNumber": question_number,
                "status": "completed",
            }

        except Exception as exc:

            last_error = exc

            print(
                "[CMAT DEBUG][RETRY]",
                {
                    "documentId": document_id,
                    "questionNumber": question_number,
                    "attempt": attempts_used,
                    "maxAttempts": MAX_REVIEW_ATTEMPTS,
                    "errorType": type(exc).__name__,
                    "error": str(exc)[:300],
                    "willRetry": (
                        attempts_used < MAX_REVIEW_ATTEMPTS
                    ),
                },
            )

            mark_question_error(
                document_id,
                question_number,
                str(exc),
                nuid,
            )

            if attempts_used < MAX_REVIEW_ATTEMPTS:

                delay_index = min(
                    attempts_used - 1,
                    len(RETRY_DELAYS_SECONDS) - 1,
                )

                time.sleep(
                    RETRY_DELAYS_SECONDS[delay_index]
                )

    return {
        "questionNumber": question_number,
        "status": "error",
        "error": str(last_error),
    }


def process_qa_job(
    document_id: str,
    nuid: str,
    review_callable: Callable[
        [dict[str, Any]],
        str,
    ],
    provider: str = "gpt",
) -> dict[str, Any]:
    print(
        "[CMAT QA BATCH] Starting:",
        {
            "documentId": document_id,
            "nuid": nuid,
            "provider": provider,
        },
    )

    job = claim_job(
        document_id,
        nuid,
    )

    if job is None:
        print(
            "[CMAT QA BATCH] Job not claimed:",
            {
                "documentId": document_id,
                "nuid": nuid,
            },
        )

        return {
            "ok": False,
            "documentId": document_id,
            "message": (
                "Job is completed, already processing, "
                "or does not exist."
            ),
        }

    print(
        "[CMAT QA BATCH] Claimed:",
        {
            "documentId": document_id,
            "status": job.get("status"),
            "questionCount": len(
                job.get(
                    "rawResponse",
                    [],
                )
            ),
        },
    )

    items_to_process = [
        item
        for item in job.get(
            "rawResponse",
            [],
        )
        if (
            isinstance(item, dict)
            and item.get("reviewStatus")
            != "completed"
            and int(
                item.get("reviewAttempts")
                or 0
            )
            < MAX_REVIEW_ATTEMPTS
        )
    ]

    print(
        "[CMAT QA BATCH] Selected:",
        {
            "documentId": document_id,
            "questionCount": len(
                items_to_process
            ),
        },
    )

    try:
        results = []

        with ThreadPoolExecutor(
            max_workers=MAX_CONCURRENT_REVIEWS
        ) as executor:
            futures = [
                executor.submit(
                    process_one_question,
                    document_id,
                    nuid,
                    item,
                    review_callable,
                    provider,
                )
                for item in items_to_process
            ]

            for future in as_completed(
                futures
            ):
                result = future.result()
                results.append(result)

                print(
                    "[CMAT QA BATCH]",
                    document_id,
                    result,
                )

        final_job = finish_job(
            document_id,
            nuid,
        )

        final_result = {
            "ok": (
                final_job.get("status")
                == "completed"
            ),
            "documentId": document_id,
            "status": final_job.get(
                "status"
            ),
            "processedQuestionCount":
                final_job.get(
                    "processedQuestionCount",
                    0,
                ),
            "failedQuestionCount":
                final_job.get(
                    "failedQuestionCount",
                    0,
                ),
            "totalQuestionCount":
                final_job.get(
                    "totalQuestionCount",
                    0,
                ),
            "processingError":
                final_job.get(
                    "processingError"
                ),
            "results": results,
        }

        print(
            "[CMAT QA BATCH] Finished:",
            final_result,
        )

        return final_result

    except Exception as exc:
        print(
            "[CMAT QA BATCH] Job failed:",
            {
                "documentId": document_id,
                "error": str(exc),
            },
        )

        mark_job_error(
            document_id,
            str(exc),
            nuid,
        )

        raise

def process_post_qa_job(
    document_id: str,
    nuid: str,
    comparison_callable: Callable[[dict[str, Any]], str],
    provider: str = "gpt",
) -> dict[str, Any]:
    """
    Compare Post-QA answers against the selected Pre-QA document.

    Unchanged answers: No Action.
    Changed answers: LLM comparison.
    Save each result immediately.
    """

    print(
        "[CMAT POST-QA] Starting:",
        {
            "documentId": document_id,
            "nuid": nuid,
        },
    )

    job = claim_job(document_id, nuid)

    if job is None:
        return {
            "ok": False,
            "documentId": document_id,
            "message": "Job not claimed.",
        }

    try:
        if (
            job.get("isPreQA")
            or not job.get("preQARefDocumentId")
        ):
            raise ValueError(
                "Invalid Post-QA document or missing reference."
            )

        preqa_document = get_pre_qa_reference(
            str(job["preQARefDocumentId"]),
            nuid=nuid,
        )

        if not preqa_document:
            raise ValueError(
                "Selected Pre-QA document was not found."
            )

        preqa_items = [
            item
            for item in preqa_document.get("rawResponse", [])
            if isinstance(item, dict)
        ]

        postqa_items = [
            item
            for item in job.get("rawResponse", [])
            if isinstance(item, dict)
        ]

        preqa_lookup = {}
        duplicate_questions = set()

        for item in preqa_items:
            key = normalize_question_for_matching(
                item.get("question")
            )

            if not key:
                continue

            if key in preqa_lookup:
                duplicate_questions.add(key)
            else:
                preqa_lookup[key] = item

        postqa_counts = {}

        for item in postqa_items:
            key = normalize_question_for_matching(
                item.get("question")
            )

            if key:
                postqa_counts[key] = (
                    postqa_counts.get(key, 0) + 1
                )

        results = []

        for item in postqa_items:
            question_number = str(
                item.get("questionNumber") or ""
            )

            question = str(
                item.get("question") or ""
            )

            existing_comparison = str(
                item.get("postqaComparison") or ""
            ).strip()

            if existing_comparison:
                results.append({
                    "questionNumber": question_number,
                    "status": "skipped",
                })
                continue

            question_key = normalize_question_for_matching(
                question
            )

            if (
                not question_key
                or question_key in duplicate_questions
                or postqa_counts.get(question_key, 0) != 1
            ):
                results.append({
                    "questionNumber": question_number,
                    "status": "unmatched",
                })
                continue

            preqa_item = preqa_lookup.get(question_key)

            if not preqa_item:
                results.append({
                    "questionNumber": question_number,
                    "status": "unmatched",
                })
                continue

            preqa_response = get_question_response_text(
                preqa_item
            )

            postqa_response = get_question_response_text(
                item
            )

            # Scenario 1: Unchanged answer.
            if preqa_response == postqa_response:
                saved = save_postqa_comparison(
                    document_id,
                    question_number,
                    "No Action",
                    nuid,
                )

                if not saved:
                    raise RuntimeError(
                        f"Failed to save No Action for {question_number}"
                    )

                results.append({
                    "questionNumber": question_number,
                    "status": "no-action",
                })
                continue

            # Scenario 2: Changed answer.
            payload = {
                "question": question,
                "postqaResponse": postqa_response,
                "preqaFinalAnswer": str(
                    preqa_item.get("finalAnswer") or ""
                ),
                "preqaAiReviewRawText": str(
                    preqa_item.get("aiReviewRawText") or ""
                ),
                "provider": provider,
            }

            last_error = None

            for attempt in range(1, MAX_REVIEW_ATTEMPTS + 1):
                try:
                    comparison = comparison_callable(payload)

                    if not isinstance(comparison, str):
                        raise ValueError(
                            "Comparison returned a non-text response."
                        )

                    comparison = comparison.strip()

                    if not comparison:
                        raise ValueError(
                            "Comparison returned an empty response."
                        )

                    saved = save_postqa_comparison(
                        document_id,
                        question_number,
                        comparison,
                        nuid,
                    )

                    if not saved:
                        raise RuntimeError(
                            "Failed to save Post-QA comparison."
                        )

                    results.append({
                        "questionNumber": question_number,
                        "status": "completed",
                    })

                    last_error = None
                    break

                except Exception as exc:
                    last_error = exc

                    print(
                        "[CMAT POST-QA][RETRY]",
                        {
                            "questionNumber": question_number,
                            "attempt": attempt,
                            "error": str(exc)[:300],
                        },
                    )

                    if attempt < MAX_REVIEW_ATTEMPTS:
                        delay_index = min(
                            attempt - 1,
                            len(RETRY_DELAYS_SECONDS) - 1,
                        )

                        time.sleep(
                            RETRY_DELAYS_SECONDS[delay_index]
                        )

            if last_error is not None:
                results.append({
                    "questionNumber": question_number,
                    "status": "error",
                    "error": str(last_error),
                })

        final_job = finish_postqa_job(
            document_id,
            nuid,
        )

        print(
            "[CMAT POST-QA] Finished:",
            {
                "documentId": document_id,
                "status": final_job.get("status"),
                "completed": final_job.get(
                    "processedQuestionCount"
                ),
                "failed": final_job.get(
                    "failedQuestionCount"
                ),
            },
        )

        return {
            "ok": final_job.get("status") == "completed",
            "documentId": document_id,
            "status": final_job.get("status"),
            "results": results,
        }

    except Exception as exc:
        mark_job_error(
            document_id,
            str(exc),
            nuid,
        )
        raise
