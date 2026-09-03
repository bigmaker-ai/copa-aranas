import fs from 'node:fs';
import path from 'node:path';
import { google } from 'googleapis';
import type { ImportPart, ImportSummary, Player, Position, StatePatch } from '@aranas/shared';

const POS_MAP: Record<string, Position> = {
  gk: 'GK', goleiro: 'GK', go: 'GK',
  df: 'DF', zagueiro: 'DF', lateral: 'DF', zag: 'DF', lat: 'DF',
  mf: 'MF', meia: 'MF', volante: 'MF', mei: 'MF', vol: 'MF',
  fw: 'FW', atacante: 'FW', ata: 'FW', centroavante: 'FW',
};

function truthy(v: unknown): boolean {
  const s = String(v ?? '').trim().toLowerCase();
  return ['sim', 's', 'x', 'true', '1', 'yes'].includes(s);
}

function parsePlayers(rows: string[][]): { players: Player[]; coach: string } {
  if (rows.length === 0) return { players: [], coach: '' };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (name: string) => header.findIndex((h) => h === name);
  const cNum = idx('numero');
  const cName = idx('nome');
  const cPos = idx('posicao');
  const cStart = idx('titular');
  const cCap = idx('capitao');

  let coach = '';
  const players: Player[] = [];
  for (const row of rows.slice(1)) {
    const name = (row[cName] ?? '').trim();
    if (!name) continue;
    const rawPos = (row[cPos] ?? '').trim().toLowerCase();
    if (rawPos === 'tec' || rawPos === 'técnico' || rawPos === 'tecnico') {
      coach = name;
      continue;
    }
    players.push({
      number: parseInt(row[cNum] ?? '0', 10) || 0,
      name,
      position: POS_MAP[rawPos] ?? 'MF',
      starter: cStart >= 0 ? truthy(row[cStart]) : true,
      captain: cCap >= 0 ? truthy(row[cCap]) : undefined,
    });
  }
  return { players, coach };
}

/* ─────────────── DADOS FICTÍCIOS (fallback sem credenciais) ─────────────── */

function mockPatch(): { patch: StatePatch; summary: ImportSummary } {
  const mk = (names: string[], coach: string) => ({
    formation: '4-3-3',
    coach,
    players: names.map((n, i) => ({
      number: i + 1,
      name: n,
      position: (i === 0 ? 'GK' : i <= 4 ? 'DF' : i <= 7 ? 'MF' : 'FW') as Position,
      starter: i < 11,
      captain: i === 3 || undefined,
    })),
  });
  const home = mk(
    ['Cauã', 'Rhuan', 'Diego', 'Marcão', 'Pedrinho', 'Léo', 'Ferreira', 'Juninho', 'Vitinho', 'Cauê', 'Robson', 'Banco 1', 'Banco 2'],
    'Prof. Aranha',
  );
  const away = mk(
    ['Gustavo', 'Alex', 'Bruno', 'Rafa', 'Thiago', 'Nando', 'Lucas', 'Well', 'Pablo', 'Denis', 'Iago', 'Reserva A', 'Reserva B'],
    'Sr. Oliveira',
  );
  return {
    patch: {
      competition: 'COPA ARANÃS',
      season: '2026',
      sponsorName: 'aperam',
      sponsorLogoUrl: '/sponsors/aperam.png',
      competitionLogoUrl: '/competition/copa-aranas.png',
      teams: {
        home: {
          name: 'ARANÃS',
          shortName: 'ARA',
          city: 'CAPELINHA-MG',
          color: '#1f9b46',
          secondaryColor: '#ffffff',
          logoUrl: '/logos/aranas.png',
        },
        away: {
          name: 'ASTON VILLA',
          shortName: 'AVP',
          city: 'PEÇANHA-MG',
          color: '#7a1f3d',
          secondaryColor: '#ffffff',
          logoUrl: '/logos/aston-villa.png',
        },
      },
      lineups: { home, away },
    },
    summary: {
      competition: 'COPA ARANÃS',
      home: { name: 'ARANÃS', players: home.players.length },
      away: { name: 'ASTON VILLA', players: away.players.length },
    },
  };
}

/* ─────────────────────────── IMPORTAÇÃO REAL ─────────────────────────── */

export interface SheetsConfig {
  spreadsheetId?: string;
  credentialsPath?: string;
  tabConfig: string;
  tabHome: string;
  tabAway: string;
}

export async function importFromSheets(
  cfg: SheetsConfig,
  parts: ImportPart[] = ['config', 'lineup:home', 'lineup:away'],
): Promise<{ patch: StatePatch; summary: ImportSummary; mock: boolean }> {
  const credPath = cfg.credentialsPath ? path.resolve(cfg.credentialsPath) : '';
  const hasCreds = !!cfg.spreadsheetId && !!credPath && fs.existsSync(credPath);

  if (!hasCreds) {
    const m = mockPatch();
    return { ...m, mock: true };
  }

  const auth = new google.auth.GoogleAuth({
    keyFile: credPath,
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  });
  const sheets = google.sheets({ version: 'v4', auth });
  const read = async (range: string): Promise<string[][]> => {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: cfg.spreadsheetId,
      range,
    });
    return (res.data.values as string[][]) ?? [];
  };

  const patch: StatePatch = {};
  const summary: ImportSummary = {};

  if (parts.includes('config')) {
    const rows = await read(`${cfg.tabConfig}!A:B`);
    const kv: Record<string, string> = {};
    for (const [k, v] of rows) if (k) kv[k.trim()] = (v ?? '').trim();
    patch.competition = kv['competition'] || undefined;
    patch.season = kv['season'] || undefined;
    patch.sponsorName = kv['sponsorName'] || kv['sponsor'] || undefined;
    patch.sponsorLogoUrl = kv['sponsorLogoUrl'] || undefined;
    patch.competitionLogoUrl = kv['competitionLogoUrl'] || undefined;
    patch.teams = {
      home: {
        name: kv['home.name'], shortName: kv['home.shortName'], city: kv['home.city'],
        color: kv['home.color'], secondaryColor: kv['home.secondaryColor'],
        logoUrl: kv['home.logoUrl'] || undefined,
      } as any,
      away: {
        name: kv['away.name'], shortName: kv['away.shortName'], city: kv['away.city'],
        color: kv['away.color'], secondaryColor: kv['away.secondaryColor'],
        logoUrl: kv['away.logoUrl'] || undefined,
      } as any,
    };
    summary.competition = kv['competition'];
  }

  patch.lineups = patch.lineups ?? {};
  if (parts.includes('lineup:home')) {
    const { players, coach } = parsePlayers(await read(`${cfg.tabHome}!A:E`));
    (patch.lineups as any).home = { coach, players, formation: '4-3-3' };
    summary.home = { name: (patch.teams as any)?.home?.name ?? 'Casa', players: players.length };
  }
  if (parts.includes('lineup:away')) {
    const { players, coach } = parsePlayers(await read(`${cfg.tabAway}!A:E`));
    (patch.lineups as any).away = { coach, players, formation: '4-3-3' };
    summary.away = { name: (patch.teams as any)?.away?.name ?? 'Visitante', players: players.length };
  }

  return { patch, summary, mock: false };
}
