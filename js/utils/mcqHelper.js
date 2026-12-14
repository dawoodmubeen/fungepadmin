// js/utils/mcqHelper.js
// Shared MCQ-count logic for the admin portal.
import { databases, CONFIG, Query } from '../appwrite/config.js';
import { authService } from '../services/authService.js';

export const MCQ_MIN = 0;
export const MCQ_MAX = 1000;

const PAGE_SIZE = 100;
const COUNTED_STATUSES = ['active', 'published'];

// Same rule as the user dashboard: active, published, or unset counts.
// Draft and archived papers do not count toward a university total.
export function isCountedStatus(status) {
    return status == null || status === '' || COUNTED_STATUSES.includes(status);
}

// Validates a raw input value. Empty means "no count yet" and returns null.
export function validateMcqCount(raw) {
    if (raw === null || raw === undefined) return { ok: true, value: null };
    const text = String(raw).trim();
    if (text === '') return { ok: true, value: null };
    if (!/^\d+$/.test(text)) {
        return { ok: false, message: 'MCQ count must be a whole number.' };
    }
    const n = Number(text);
    if (n < MCQ_MIN || n > MCQ_MAX) {
        return { ok: false, message: `MCQ count must be between ${MCQ_MIN} and ${MCQ_MAX}.` };
    }
    return { ok: true, value: n };
}

// Loads every past paper matching the queries, paging past Appwrite's per-request limit.
export async function fetchAllPapers(queries = []) {
    const docs = [];
    let cursor = null;
    for (;;) {
        const q = [...queries, Query.limit(PAGE_SIZE)];
        if (cursor) q.push(Query.cursorAfter(cursor));
        const res = await databases.listDocuments(CONFIG.databaseId, CONFIG.pastPapersCol, q);
        docs.push(...res.documents);
        if (res.documents.length < PAGE_SIZE) break;
        cursor = res.documents[res.documents.length - 1].$id;
    }
    return docs;
}

/**
 * Recalculates universities.total_mcqs from the university's counted papers.
 * Writes 0 when there are no counted papers. Returns the new total,
 * or null when no university id is given (e.g. "Generic" papers).
 */
export async function recalcUniversityTotal(universityId) {
    if (!universityId) return null;

    const papers = await fetchAllPapers([Query.equal('university_id', universityId)]);
    const total = papers
        .filter(p => isCountedStatus(p.status))
        .reduce((sum, p) => sum + (Number(p.mcq_count) || 0), 0);

    await databases.updateDocument(CONFIG.databaseId, CONFIG.universitiesCol, universityId, {
        total_mcqs: total
    });
    return total;
}

// Recalculates several universities (e.g. old and new university on a move).
export async function recalcUniversities(universityIds) {
    const unique = [...new Set((universityIds || []).filter(Boolean))];
    const results = {};
    for (const id of unique) {
        results[id] = await recalcUniversityTotal(id);
    }
    return results;
}

// Counts a university's counted papers that have no MCQ count yet.
export function countMissingForUniversity(papers, universityId) {
    return (papers || []).filter(p =>
        p.university_id === universityId &&
        isCountedStatus(p.status) &&
        p.mcq_count == null
    ).length;
}

// Audit entry for every mcq_count change. Written to the console (no log collection exists yet).
export async function logMcqAudit({ paperId, oldValue, newValue }) {
    let adminId = 'unknown_admin';
    try {
        const user = await authService.getCurrentUser();
        if (user) adminId = user.$id;
    } catch (e) {
        // Keep the audit entry even if the session lookup fails.
    }
    console.info('[mcq-audit]', {
        paper_id: paperId,
        old_value: oldValue ?? null,
        new_value: newValue ?? null,
        admin_id: adminId,
        timestamp: new Date().toISOString()
    });
}
