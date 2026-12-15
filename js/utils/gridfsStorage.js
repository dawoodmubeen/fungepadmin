import { account } from '../appwrite/config.js';

export const MAX_RAW_FILE_BYTES = 3 * 1024 * 1024;
export const MAX_UPLOAD_SIZE_BYTES = MAX_RAW_FILE_BYTES; // 4.5 MB Vercel limit

const STORAGE_API_BASE = (
  typeof window !== 'undefined' &&
  (window.location.hostname === 'www.fungep.app' || window.location.hostname === 'fungep.app')
)
  ? ''
  : 'https://www.fungep.app';

let cachedJwt = null;
let cachedJwtAt = 0;
const JWT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function getAdminJwt(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedJwt && (now - cachedJwtAt) < JWT_CACHE_TTL_MS) {
    return cachedJwt;
  }
  const res = await account.createJWT();
  cachedJwt = res.jwt;
  cachedJwtAt = now;
  return cachedJwt;
}

export function validateFileSize(file) {
  if (!file) {
    throw new Error('No file provided.');
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    throw new Error(`File "${file.name}" (${sizeMb} MB) is too large. The maximum is 3 MB.`);
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Failed to read file as base64.'));
        return;
      }
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

export async function uploadToGridFS(file, category, visibility = 'private') {
  validateFileSize(file);
  const jwt = await getAdminJwt();
  const base64Data = await fileToBase64(file);

  const response = await fetch(`${STORAGE_API_BASE}/api/storage/upload`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${jwt}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      filename: file.name || 'file',
      contentType: file.type || 'application/octet-stream',
      category,
      visibility,
      base64Data
    })
  });

  if (!response.ok) {
    let errMsg = `Upload failed (${response.status})`;
    try {
      const errData = await response.json();
      errMsg = errData.error || errData.message || errMsg;
    } catch (_) {
      // ignore JSON parse error
    }
    throw new Error(errMsg);
  }

  const data = await response.json();
  if (!data.fileId) {
    throw new Error('Upload succeeded but no fileId was returned.');
  }
  return data.fileId;
}

export async function deleteFromGridFS(fileId) {
  if (!fileId) return;
  const jwt = await getAdminJwt();
  const response = await fetch(`${STORAGE_API_BASE}/api/storage/file/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${jwt}`
    }
  });

  if (!response.ok) {
    let errMsg = `Delete failed (${response.status})`;
    try {
      const errData = await response.json();
      errMsg = errData.error || errData.message || errMsg;
    } catch (_) {
      // ignore
    }
    throw new Error(errMsg);
  }
}

export async function fetchGridFSFile(fileId, mode = 'download') {
  const jwt = await getAdminJwt();
  const response = await fetch(`${STORAGE_API_BASE}/api/storage/file/${encodeURIComponent(fileId)}/${mode}`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${jwt}`
    }
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch file (${response.status})`);
  }
  return response;
}

export async function getGridFSBlobUrl(fileId, mode = 'preview') {
  const response = await fetchGridFSFile(fileId, mode);
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

export async function openGridFSFileInNewTab(fileId, mode = 'preview') {
  const blobUrl = await getGridFSBlobUrl(fileId, mode);
  window.open(blobUrl, '_blank');
}

export function hydrateGridFSImages(root = document) {
  if (!root) return;
  root.querySelectorAll('img[data-gridfs-img]').forEach(async (img) => {
    const fileId = img.getAttribute('data-gridfs-img');
    if (!fileId) return;
    try {
      const blobUrl = await getGridFSBlobUrl(fileId, 'preview');
      img.src = blobUrl;
    } catch (err) {
      console.warn(`Failed to load GridFS image ${fileId}:`, err);
    }
  });
}
