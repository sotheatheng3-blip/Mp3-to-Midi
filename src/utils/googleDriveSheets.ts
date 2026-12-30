import type { TranscriptionProject } from '../types/midi';
import { buildMidiBytes } from './midiExporter';
import { buildMusicXml } from './musicXmlExporter';

export interface DriveAudioFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime: string;
  webViewLink?: string;
}

export interface DriveFolderInfo {
  id: string;
  name: string;
  webViewLink: string;
}

export interface CatalogSpreadsheetInfo {
  spreadsheetId: string;
  title: string;
  sheetName: string;
  spreadsheetUrl: string;
}

export interface CatalogEntryRow {
  rowNumber: number;
  timestamp: string;
  title: string;
  fileName: string;
  sizeMb: string;
  durationSec: string;
  bpm: string;
  keySignature: string;
  timeSignature: string;
  trackCount: string;
  noteCount: string;
  instruments: string;
  midiLink: string;
  sheetMusicLink: string;
  audioLink: string;
}

export interface CloudSyncResult {
  folder: DriveFolderInfo;
  spreadsheet: CatalogSpreadsheetInfo;
  midiFile: { id: string; name: string; webViewLink: string };
  musicXmlFile: { id: string; name: string; webViewLink: string };
  audioFile?: { id: string; name: string; webViewLink: string };
}

const STEMSCORE_FOLDER_NAME = 'StemScore Transcriptions';
const CATALOG_SPREADSHEET_TITLE = 'StemScore Audio-to-MIDI Catalog';

const CATALOG_HEADERS = [
  'Timestamp',
  'Song Title',
  'Source Audio',
  'Size (MB)',
  'Duration (s)',
  'Tempo (BPM)',
  'Key Signature',
  'Time Signature',
  'Track Count',
  'Total Notes',
  'Detected Instruments',
  'MIDI File Link',
  'Sheet Music Link',
  'Audio File Link',
];

const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.aiff', '.aif', '.m4a', '.aac'];

const GOOGLE_API_TIMEOUT_MS = 350_000; // 350 seconds

async function googleApiFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), GOOGLE_API_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      headers,
      signal: init.signal || controller.signal,
    });
    if (!res.ok) {
      let detail = `Google API error (${res.status})`;
      try {
        const json = (await res.json()) as { error?: { message?: string } };
        if (json.error?.message) {
          detail = json.error.message;
        }
      } catch {
        // ignore non-json error body
      }
      const err = new Error(detail) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return res;
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Google Drive / Sheets transfer timed out after 350 seconds.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function quoteSheetTabName(tabName: string): string {
  return `'${tabName.replace(/'/g, "''")}'`;
}

export async function findOrCreateStemScoreFolder(accessToken: string): Promise<DriveFolderInfo> {
  const q = `name='${escapeDriveQueryValue(STEMSCORE_FOLDER_NAME)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const searchUrl = new URL('https://www.googleapis.com/drive/v3/files');
  searchUrl.searchParams.set('q', q);
  searchUrl.searchParams.set('fields', 'files(id,name,webViewLink)');
  searchUrl.searchParams.set('pageSize', '5');

  const searchRes = await googleApiFetch(searchUrl.toString(), accessToken);
  const searchData = (await searchRes.json()) as {
    files?: Array<{ id: string; name: string; webViewLink?: string }>;
  };

  if (searchData.files && searchData.files.length > 0) {
    const existing = searchData.files[0];
    return {
      id: existing.id,
      name: existing.name,
      webViewLink: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const createRes = await googleApiFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: STEMSCORE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  const created = (await createRes.json()) as { id: string; name: string; webViewLink?: string };
  return {
    id: created.id,
    name: created.name,
    webViewLink: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

export async function listDriveAudioFiles(
  accessToken: string,
  searchQuery = ''
): Promise<DriveAudioFile[]> {
  const extFilters = AUDIO_EXTENSIONS.map((ext) => `name contains '${ext}'`).join(' or ');
  let q = `trashed=false and (mimeType contains 'audio/' or ${extFilters})`;
  if (searchQuery.trim()) {
    q += ` and name contains '${escapeDriveQueryValue(searchQuery.trim())}'`;
  }

  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', q);
  url.searchParams.set('orderBy', 'modifiedTime desc');
  url.searchParams.set('pageSize', '25');
  url.searchParams.set('fields', 'files(id,name,mimeType,size,modifiedTime,webViewLink)');

  const res = await googleApiFetch(url.toString(), accessToken);
  const data = (await res.json()) as {
    files?: Array<{
      id: string;
      name: string;
      mimeType?: string;
      size?: string;
      modifiedTime?: string;
      webViewLink?: string;
    }>;
  };

  return (data.files || []).map((f) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType || 'audio/mpeg',
    sizeBytes: Number(f.size) || 0,
    modifiedTime: f.modifiedTime || '',
    webViewLink: f.webViewLink,
  }));
}

export async function downloadDriveAudioAsFile(
  accessToken: string,
  driveFile: DriveAudioFile
): Promise<File> {
  if (driveFile.sizeBytes > 150 * 1024 * 1024) {
    throw new Error(
      `"${driveFile.name}" is larger than the 150 MB upload limit.`
    );
  }
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFile.id)}?alt=media`;
  const res = await googleApiFetch(url, accessToken);
  const blob = await res.blob();
  const mime = driveFile.mimeType || blob.type || 'audio/mpeg';
  return new File([blob], driveFile.name, { type: mime });
}

export async function uploadBlobToDriveFolder(
  accessToken: string,
  folderId: string,
  fileName: string,
  mimeType: string,
  content: Blob
): Promise<{ id: string; name: string; webViewLink: string }> {
  const boundary = `stemscore_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metadata = JSON.stringify({
    name: fileName,
    parents: [folderId],
    mimeType,
  });

  const preamble =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`;
  const epilogue = `\r\n--${boundary}--`;

  const multipartBody = new Blob([preamble, content, epilogue], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await googleApiFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    accessToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  const data = (await res.json()) as { id: string; name: string; webViewLink?: string };
  return {
    id: data.id,
    name: data.name,
    webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
  };
}

export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  await googleApiFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    accessToken,
    { method: 'DELETE' }
  );
}

async function getSpreadsheetMeta(
  accessToken: string,
  spreadsheetId: string
): Promise<CatalogSpreadsheetInfo> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`;
  const res = await googleApiFetch(url, accessToken);
  const data = (await res.json()) as {
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  };

  const firstSheetTitle = data.sheets?.[0]?.properties?.title || 'Catalog';
  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || CATALOG_SPREADSHEET_TITLE,
    sheetName: firstSheetTitle,
    spreadsheetUrl:
      data.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}/edit`,
  };
}

async function ensureCatalogHeaders(
  accessToken: string,
  spreadsheet: CatalogSpreadsheetInfo
): Promise<void> {
  const tabRef = quoteSheetTabName(spreadsheet.sheetName);
  const readUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheet.spreadsheetId
  )}/values/${encodeURIComponent(`${tabRef}!A1:N1`)}`;

  const readRes = await googleApiFetch(readUrl, accessToken);
  const readData = (await readRes.json()) as { values?: string[][] };
  const firstRow = readData.values?.[0] || [];
  if (firstRow.length > 0 && firstRow[0] === CATALOG_HEADERS[0]) {
    return;
  }

  const writeUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheet.spreadsheetId
  )}/values/${encodeURIComponent(`${tabRef}!A1:N1`)}?valueInputOption=USER_ENTERED`;

  await googleApiFetch(writeUrl, accessToken, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      values: [CATALOG_HEADERS],
    }),
  });
}

export async function findOrCreateCatalogSpreadsheet(
  accessToken: string,
  folderId: string
): Promise<CatalogSpreadsheetInfo> {
  const q = `name='${escapeDriveQueryValue(CATALOG_SPREADSHEET_TITLE)}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
  const searchUrl = new URL('https://www.googleapis.com/drive/v3/files');
  searchUrl.searchParams.set('q', q);
  searchUrl.searchParams.set('fields', 'files(id,name)');
  searchUrl.searchParams.set('pageSize', '5');

  const searchRes = await googleApiFetch(searchUrl.toString(), accessToken);
  const searchData = (await searchRes.json()) as { files?: Array<{ id: string; name: string }> };

  let spreadsheetId = searchData.files?.[0]?.id;

  if (!spreadsheetId) {
    const createRes = await googleApiFetch(
      'https://sheets.googleapis.com/v4/spreadsheets',
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          properties: { title: CATALOG_SPREADSHEET_TITLE },
          sheets: [{ properties: { title: 'Catalog' } }],
        }),
      }
    );
    const created = (await createRes.json()) as { spreadsheetId: string };
    spreadsheetId = created.spreadsheetId;

    // Move the new spreadsheet into the StemScore Transcriptions Drive folder
    try {
      const parentCheck = await googleApiFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}?fields=parents`,
        accessToken
      );
      const parentJson = (await parentCheck.json()) as { parents?: string[] };
      const removeParents = (parentJson.parents || []).join(',');
      const moveUrl = new URL(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}`
      );
      moveUrl.searchParams.set('addParents', folderId);
      if (removeParents) moveUrl.searchParams.set('removeParents', removeParents);
      await googleApiFetch(moveUrl.toString(), accessToken, { method: 'PATCH' });
    } catch {
      // Folder move is best-effort; spreadsheet still works in Drive root
    }
  }

  const info = await getSpreadsheetMeta(accessToken, spreadsheetId);
  await ensureCatalogHeaders(accessToken, info);
  return info;
}

export async function readCatalogRows(
  accessToken: string,
  spreadsheet: CatalogSpreadsheetInfo
): Promise<CatalogEntryRow[]> {
  const tabRef = quoteSheetTabName(spreadsheet.sheetName);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheet.spreadsheetId
  )}/values/${encodeURIComponent(`${tabRef}!A2:N100`)}`;

  const res = await googleApiFetch(url, accessToken);
  const data = (await res.json()) as { values?: string[][] };
  const rows = data.values || [];

  return rows
    .map((cells, idx) => ({
      rowNumber: idx + 2,
      timestamp: cells[0] || '',
      title: cells[1] || 'Untitled',
      fileName: cells[2] || '',
      sizeMb: cells[3] || '',
      durationSec: cells[4] || '',
      bpm: cells[5] || '',
      keySignature: cells[6] || '',
      timeSignature: cells[7] || '',
      trackCount: cells[8] || '',
      noteCount: cells[9] || '',
      instruments: cells[10] || '',
      midiLink: cells[11] || '',
      sheetMusicLink: cells[12] || '',
      audioLink: cells[13] || '',
    }))
    .filter((r) => r.title || r.fileName)
    .reverse();
}

export async function clearCatalogRow(
  accessToken: string,
  spreadsheet: CatalogSpreadsheetInfo,
  rowNumber: number
): Promise<void> {
  const tabRef = quoteSheetTabName(spreadsheet.sheetName);
  const range = `${tabRef}!A${rowNumber}:N${rowNumber}`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheet.spreadsheetId
  )}/values/${encodeURIComponent(range)}:clear`;

  await googleApiFetch(url, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
}

export async function syncProjectToDriveAndSheets(
  accessToken: string,
  project: TranscriptionProject,
  audioBlob?: Blob | null
): Promise<CloudSyncResult> {
  const folder = await findOrCreateStemScoreFolder(accessToken);
  const spreadsheet = await findOrCreateCatalogSpreadsheet(accessToken, folder.id);

  const safeBase = (project.title || 'stemscore-project')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'stemscore-project';

  const midiBytes = buildMidiBytes(project);
  const midiBlob = new Blob([midiBytes.buffer as ArrayBuffer], { type: 'audio/midi' });
  const midiFile = await uploadBlobToDriveFolder(
    accessToken,
    folder.id,
    `${safeBase}.mid`,
    'audio/midi',
    midiBlob
  );

  const xml = buildMusicXml(project);
  const xmlBlob = new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' });
  const musicXmlFile = await uploadBlobToDriveFolder(
    accessToken,
    folder.id,
    `${safeBase}.musicxml`,
    'application/xml',
    xmlBlob
  );

  let audioFile: { id: string; name: string; webViewLink: string } | undefined;
  if (audioBlob) {
    audioFile = await uploadBlobToDriveFolder(
      accessToken,
      folder.id,
      project.fileName || `${safeBase}.wav`,
      audioBlob.type || 'audio/mpeg',
      audioBlob
    );
  }

  const totalNotes = project.tracks.reduce((acc, t) => acc + t.notes.length, 0);
  const instruments = project.tracks.map((t) => t.name).join(', ');
  const sizeMb = project.fileSizeBytes
    ? (project.fileSizeBytes / (1024 * 1024)).toFixed(2)
    : audioBlob
      ? (audioBlob.size / (1024 * 1024)).toFixed(2)
      : '0.00';

  const row = [
    new Date().toISOString(),
    project.title,
    project.fileName,
    sizeMb,
    String(Math.round(project.durationSeconds)),
    String(Math.round(project.detectedAudioBpm || project.tempoBpm || 120)),
    project.keySignature || 'C Major',
    `${project.timeSignature?.numerator || 4}/${project.timeSignature?.denominator || 4}`,
    String(project.tracks.length),
    String(totalNotes),
    instruments,
    midiFile.webViewLink,
    musicXmlFile.webViewLink,
    audioFile?.webViewLink || '',
  ];

  const tabRef = quoteSheetTabName(spreadsheet.sheetName);
  const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheet.spreadsheetId
  )}/values/${encodeURIComponent(`${tabRef}!A:N`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

  await googleApiFetch(appendUrl, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [row] }),
  });

  return {
    folder,
    spreadsheet,
    midiFile,
    musicXmlFile,
    audioFile,
  };
}
