import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * JANELA "ESCOLHER PASTA" do Windows, aberta no PC da transmissão (botões 📁 do painel/celular).
 *  - a janela NORMAL do Explorer (a moderna: barra de endereço, atalhos do lado, busca) — o seletor de
 *    pastas do próprio Windows (IFileOpenDialog com "escolher pasta"), não a árvore antiga
 *  - abre NA FRENTE: o PowerShell esconde só o console dele (-WindowStyle Hidden). Com windowsHide o
 *    Windows aplicava o "escondido" na primeira janela do programa — a própria janela nascia invisível
 *  - uma de cada vez; sem resposta em 5 min, fecha sozinha
 */
let open: ChildProcess | null = null;

const CS = `
using System;
using System.Runtime.InteropServices;
public static class CopaPick {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialogRCW {}
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
    void SetOptions(uint fos); void GetOptions(out uint fos);
    void SetDefaultFolder(IShellItem psi); void SetFolder(IShellItem psi);
    void GetFolder(); void GetCurrentSelection(); void SetFileName(); void GetFileName();
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
    void SetFileNameLabel();
    void GetResult(out IShellItem ppsi);
  }
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(); void GetParent();
    void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem item);
  public static string Pick(IntPtr owner, string title, string start, bool file) {
    var d = (IFileDialog)new FileOpenDialogRCW();
    d.SetOptions(file ? (uint)(0x40 | 0x800 | 0x1000) : (uint)(0x20 | 0x40 | 0x800)); // PASTA (ou ARQUIVO) · só de verdade · precisa existir
    d.SetTitle(title);
    d.SetOkButtonLabel(file ? "Usar este arquivo" : "Usar esta pasta");
    try {
      IShellItem f; SHCreateItemFromParsingName(start, IntPtr.Zero, new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), out f);
      d.SetFolder(f);
    } catch {}
    if (d.Show(owner) != 0) return "";
    IShellItem r; d.GetResult(out r);
    string p; r.GetDisplayName(0x80058000, out p); // caminho completo
    return p;
  }
}`;

export function pickFolder(title: string, start: string, file = false): Promise<{ ok: boolean; folder?: string; error?: string }> {
  if (open) return Promise.resolve({ ok: false, error: 'a janela de escolher pasta já está aberta no PC da transmissão' });
  const esc = (s: string) => s.replace(/'/g, "''");
  const ps = [
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    `Add-Type -TypeDefinition @'\n${CS}\n'@`,
    // dona invisível "sempre na frente": a janela abre por cima do OBS e do navegador
    '$o=New-Object System.Windows.Forms.Form -Property @{TopMost=$true;ShowInTaskbar=$false;Width=1;Height=1;StartPosition="CenterScreen";Opacity=0}',
    '$o.Show();$o.Activate()',
    `$r=[CopaPick]::Pick($o.Handle,'${esc(title)}','${esc(start)}',$${file ? 'true' : 'false'})`,
    '$o.Close()',
    'if($r){ $r }',
  ].join('\n');
  return new Promise((resolve) => {
    // o script vai num arquivo .ps1 temporário (com BOM: o PowerShell 5 lê os acentos certo)
    const file = path.join(os.tmpdir(), `copa-escolher-pasta-${process.pid}.ps1`);
    fs.writeFileSync(file, '﻿' + ps, 'utf8');
    const p = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', file], { windowsHide: false });
    open = p;
    let out = '';
    let err = '';
    const t = setTimeout(() => { try { p.kill(); } catch { /* */ } }, 5 * 60_000);
    p.stdout?.on('data', (d) => (out += d));
    p.stderr?.on('data', (d) => (err += d));
    p.on('close', () => {
      clearTimeout(t);
      open = null;
      const folder = out.trim().split(/\r?\n/).pop()?.trim() ?? '';
      if (!folder && err.trim()) console.log('[pasta] janela de escolher pasta:', err.trim().split('\n')[0]);
      resolve(folder ? { ok: true, folder } : { ok: false, error: '' });
    });
    p.on('error', (e) => { clearTimeout(t); open = null; resolve({ ok: false, error: e.message }); });
  });
}

/** mesma janela, escolhendo um ARQUIVO (ex.: a vinheta dos melhores momentos) */
export function pickFile(title: string, start: string): Promise<{ ok: boolean; file?: string; error?: string }> {
  return pickFolder(title, start, true).then((r) => ({ ok: r.ok, file: r.folder, error: r.error }));
}
