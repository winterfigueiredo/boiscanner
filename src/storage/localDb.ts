import type { AnimalProfile, CountSession, DatasetSample } from '../types/scanner';
import { formatHornLabel, formatSizeLabel } from '../core/animalSignature';

const DB_NAME = 'boiscanner_db';
const DB_VERSION = 2;
const STORE_SESSIONS = 'sessions';
const STORE_MODELS = 'models';
const STORE_DATASET = 'dataset';
const STORE_ANIMALS = 'animals';

export interface StoredOnnxModel {
  key: 'active';
  name: string;
  sizeBytes: number;
  buffer: ArrayBuffer;
  savedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MODELS)) {
        db.createObjectStore(STORE_MODELS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_DATASET)) {
        db.createObjectStore(STORE_DATASET, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_ANIMALS)) {
        db.createObjectStore(STORE_ANIMALS, { keyPath: 'animalId' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveSession(session: CountSession): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    tx.objectStore(STORE_SESSIONS).put(session);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listSessions(): Promise<CountSession[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const req = tx.objectStore(STORE_SESSIONS).getAll();
    req.onsuccess = () => {
      const items = (req.result as CountSession[]) ?? [];
      items.sort((a, b) => b.endedAt - a.endedAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteSession(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    tx.objectStore(STORE_SESSIONS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveStoredModel(
  name: string,
  buffer: ArrayBuffer
): Promise<void> {
  const db = await openDb();
  const payload: StoredOnnxModel = {
    key: 'active',
    name,
    sizeBytes: buffer.byteLength,
    buffer,
    savedAt: Date.now(),
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MODELS, 'readwrite');
    tx.objectStore(STORE_MODELS).put(payload);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadStoredModel(): Promise<StoredOnnxModel | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MODELS, 'readonly');
    const req = tx.objectStore(STORE_MODELS).get('active');
    req.onsuccess = () => resolve((req.result as StoredOnnxModel) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function clearStoredModel(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MODELS, 'readwrite');
    tx.objectStore(STORE_MODELS).delete('active');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveDatasetSample(sample: DatasetSample): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DATASET, 'readwrite');
    tx.objectStore(STORE_DATASET).put(sample);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listDatasetSamples(): Promise<DatasetSample[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DATASET, 'readonly');
    const req = tx.objectStore(STORE_DATASET).getAll();
    req.onsuccess = () => {
      const items = (req.result as DatasetSample[]) ?? [];
      items.sort((a, b) => b.capturedAt - a.capturedAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteDatasetSample(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DATASET, 'readwrite');
    tx.objectStore(STORE_DATASET).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveAnimalProfiles(
  profiles: readonly AnimalProfile[]
): Promise<void> {
  if (profiles.length === 0) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ANIMALS, 'readwrite');
    const store = tx.objectStore(STORE_ANIMALS);
    for (const profile of profiles) {
      store.put(profile);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listAnimalProfiles(): Promise<AnimalProfile[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ANIMALS, 'readonly');
    const req = tx.objectStore(STORE_ANIMALS).getAll();
    req.onsuccess = () => {
      const items = (req.result as AnimalProfile[]) ?? [];
      items.sort((a, b) => b.lastSeenAt - a.lastSeenAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function clearAnimalProfiles(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ANIMALS, 'readwrite');
    tx.objectStore(STORE_ANIMALS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Sanitiza células CSV contra fórmula injection (Excel/Sheets).
 */
export function sanitizeCsvCell(value: string | number): string {
  const str = String(value);
  const dangerousStart = /^[=+\-@\t\r]/;
  const safe = dangerousStart.test(str) ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildSessionCsv(session: CountSession): string {
  const lines: string[] = [];
  lines.push('Secao,Campo,Valor');
  lines.push(`Resumo,Lote,${sanitizeCsvCell(session.lotName || 'Sem nome')}`);
  lines.push(`Resumo,Modo,${sanitizeCsvCell(session.mode)}`);
  lines.push(`Resumo,Fonte,${sanitizeCsvCell(session.source)}`);
  lines.push(`Resumo,Modelo,${sanitizeCsvCell(session.modelName)}`);
  lines.push(
    `Resumo,Inicio,${sanitizeCsvCell(new Date(session.startedAt).toISOString())}`
  );
  lines.push(
    `Resumo,Fim,${sanitizeCsvCell(new Date(session.endedAt).toISOString())}`
  );

  if (session.countingLineConfig) {
    const cfg = session.countingLineConfig;
    lines.push(`LinhaVirtual,Orientacao,${sanitizeCsvCell(cfg.orientation)}`);
    lines.push(`LinhaVirtual,PosicaoNormalizada,${cfg.position.toFixed(3)}`);
    lines.push(
      `LinhaVirtual,SentidoA,${sanitizeCsvCell(cfg.direction_a_label)}`
    );
    lines.push(
      `LinhaVirtual,SentidoB,${sanitizeCsvCell(cfg.direction_b_label)}`
    );
  }

  lines.push(`Indicadores,Entradas,${session.indicators.entries}`);
  lines.push(`Indicadores,Saidas,${session.indicators.exits}`);
  lines.push(
    `Indicadores,TotalCruzamentos,${session.indicators.totalCrossings}`
  );
  lines.push(
    `Indicadores,IndividuosUnicosConfirmados,${session.indicators.uniqueConfirmed}`
  );
  lines.push(
    `Indicadores,IdentidadeIncerta,${session.indicators.uncertainCount}`
  );
  lines.push(`Indicadores,OcupacaoFinal,${session.indicators.occupancy}`);
  lines.push(`Contagem,Total,${session.counts.total}`);
  lines.push(`Contagem,Bezerro,${session.counts.bezerro}`);
  lines.push(`Contagem,Vaca,${session.counts.vaca}`);
  lines.push(`Contagem,Boi,${session.counts.boi}`);

  if (session.events.length > 0) {
    lines.push('');
    lines.push(
      'EventoID,TrackID,AnimalID,IdentidadeStatus,Categoria,Direcao,TipoEvento,Confianca,QualidadeEstabilizacao,HorarioISO'
    );
    for (const evt of session.events) {
      lines.push(
        [
          sanitizeCsvCell(evt.id),
          evt.track_id,
          sanitizeCsvCell(evt.animal_id ?? ''),
          sanitizeCsvCell(evt.identity_status),
          sanitizeCsvCell(evt.category),
          sanitizeCsvCell(evt.direction),
          sanitizeCsvCell(evt.event_type),
          evt.confidence.toFixed(2),
          evt.stabilization_quality.toFixed(2),
          sanitizeCsvCell(new Date(evt.timestamp).toISOString()),
        ].join(',')
      );
    }
  }

  if (session.recordedAnimals && session.recordedAnimals.length > 0) {
    lines.push('');
    lines.push(
      'AnimalID,Nome,Categoria,Cor,MudancaColoracao,Chifre,Porte,AngulosGravados,VezesVisto'
    );
    for (const animal of session.recordedAnimals) {
      lines.push(
        [
          sanitizeCsvCell(animal.animalId),
          sanitizeCsvCell(animal.name ?? ''),
          sanitizeCsvCell(animal.category),
          sanitizeCsvCell(animal.traits?.coatColor ?? ''),
          sanitizeCsvCell(animal.traits?.colorPattern ?? ''),
          sanitizeCsvCell(
            animal.traits ? formatHornLabel(animal.traits.hornStatus) : ''
          ),
          sanitizeCsvCell(
            animal.traits ? formatSizeLabel(animal.traits.sizeClass) : ''
          ),
          animal.templates.length,
          animal.seenCount,
        ].join(',')
      );
    }
  }

  if (session.stabilizationHistory.length > 0) {
    lines.push('');
    lines.push('EstabilizacaoHorarioISO,Status,Score,Motivo');
    for (const rec of session.stabilizationHistory) {
      lines.push(
        [
          sanitizeCsvCell(new Date(rec.timestamp).toISOString()),
          sanitizeCsvCell(rec.status),
          rec.quality_score.toFixed(2),
          sanitizeCsvCell(rec.reason),
        ].join(',')
      );
    }
  }

  return lines.join('\n');
}

export function downloadSessionCsv(session: CountSession): void {
  const csv = buildSessionCsv(session);
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = (session.lotName || 'lote')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  a.href = url;
  a.download = `boiscanner-${slug || 'contagem'}-${new Date(session.endedAt)
    .toISOString()
    .slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function formatSessionShareText(session: CountSession): string {
  const dateStr = new Date(session.endedAt).toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  const modeLabel = session.mode === 'porteira' ? 'Porteira' : 'A Pasto';
  const lines = [
    `BoiScanner — Relatório (${modeLabel})`,
    `Lote: ${session.lotName || 'Não informado'}`,
    `Data: ${dateStr}`,
  ];
  if (session.mode === 'porteira') {
    lines.push(
      `Entradas: ${session.indicators.entries} | Saídas: ${session.indicators.exits} | Únicos: ${session.indicators.uniqueConfirmed}`
    );
  }
  lines.push(
    `Total: ${session.counts.total} cabeças`,
    `• Bezerros: ${session.counts.bezerro}`,
    `• Vacas: ${session.counts.vaca}`,
    `• Bois: ${session.counts.boi}`
  );
  return lines.join('\n');
}
