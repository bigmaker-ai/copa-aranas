#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Copa Aranãs — Painel de Controle
================================
Programa único (dois cliques) para operar o sistema de overlays sem terminal:

  * liga / desliga / reinicia os 3 servidores (servidor, overlay, painel)
  * mostra quais portas estão no ar (verde) ou fora (vermelho)
  * mostra o IP deste PC (o que o operador digita / escaneia no celular)
  * botões de "socorro" para os travamentos mais comuns
  * um console com o log de tudo que está acontecendo

Não precisa de nenhuma biblioteca extra — só o Python (tkinter já vem junto).
Rode pelo  PAINEL.bat  na pasta do projeto.
"""

import os
import queue
import shutil
import socket
import subprocess
import sys
import threading
import time
import tkinter as tk
from tkinter import scrolledtext, messagebox

# --------------------------------------------------------------------------- #
#  Caminhos e configuração                                                     #
# --------------------------------------------------------------------------- #

MONITOR_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(MONITOR_DIR)          # pasta "01 - Automação OBS"

PORTS = {
    "Servidor (dados)": 4000,
    "Overlay (vai no OBS)": 5173,
    "Painel do operador": 5174,
}
OBS_LABEL = "OBS (replay)"

PANEL_URL = "http://localhost:5174"
OVERLAY_URL = "http://localhost:5173"

COL_BG = "#0f1712"
COL_CARD = "#16211a"
COL_TEXT = "#e8f5ec"
COL_MUTED = "#8fae9b"
COL_GREEN = "#33e02a"
COL_RED = "#ff5a4d"
COL_AMBER = "#f5b53d"
COL_ACCENT = "#1f7a3d"


def npm_cmd() -> str | None:
    return shutil.which("npm") or shutil.which("npm.cmd")


def node_cmd() -> str | None:
    return shutil.which("node")


def obs_target() -> tuple[str, int]:
    """Lê host:porta do obs-websocket a partir do server/.env (padrão 127.0.0.1:4455)."""
    host, port = "127.0.0.1", 4455
    env_path = os.path.join(ROOT, "server", ".env")
    try:
        with open(env_path, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line.startswith("OBS_URL="):
                    val = line.split("=", 1)[1].strip().strip('"').strip("'")
                    val = val.replace("ws://", "").replace("wss://", "")
                    if "/" in val:
                        val = val.split("/", 1)[0]
                    if ":" in val:
                        h, p = val.rsplit(":", 1)
                        host = h or host
                        port = int(p)
    except (OSError, ValueError):
        pass
    return host, port


def port_alive(port: int, host: str = "127.0.0.1") -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.4):
            return True
    except OSError:
        return False


def lan_ips() -> list[str]:
    """IPs IPv4 privados deste PC, o provável primeiro."""
    found: list[str] = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        found.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in found and not ip.startswith("127."):
                found.append(ip)
    except socket.gaierror:
        pass
    priv = [ip for ip in found if ip.startswith(("192.168.", "10.")) or ip.startswith("172.")]
    rest = [ip for ip in found if ip not in priv]
    return priv + rest or ["(sem rede)"]


# --------------------------------------------------------------------------- #
#  App                                                                         #
# --------------------------------------------------------------------------- #

class Painel:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.proc: subprocess.Popen | None = None
        self.logq: "queue.Queue[str]" = queue.Queue()
        self.obs_host, self.obs_port = obs_target()

        root.title("Copa Aranãs — Painel de Controle")
        root.configure(bg=COL_BG)
        root.geometry("760x620")
        root.minsize(680, 560)

        self._build_header()
        self._build_status()
        self._build_main_buttons()
        self._build_rescue()
        self._build_log()

        self.log("Painel pronto. Clique em  ▶ INICIAR TUDO  para subir o sistema.")
        if not npm_cmd():
            self.log("!! Node.js não encontrado. Instale pelo INSTALL.md antes de iniciar.")

        self._pump_log()
        self._refresh_status()
        root.protocol("WM_DELETE_WINDOW", self._on_close)

    # ---- construção da tela ------------------------------------------------ #

    def _card(self, parent) -> tk.Frame:
        f = tk.Frame(parent, bg=COL_CARD, padx=14, pady=12)
        f.pack(fill="x", padx=12, pady=(0, 10))
        return f

    def _build_header(self):
        f = tk.Frame(self.root, bg=COL_BG, padx=12, pady=12)
        f.pack(fill="x")
        tk.Label(f, text="COPA ARANÃS", bg=COL_BG, fg=COL_GREEN,
                 font=("Segoe UI", 16, "bold")).pack(side="left")
        tk.Label(f, text="  painel de controle da transmissão", bg=COL_BG,
                 fg=COL_MUTED, font=("Segoe UI", 10)).pack(side="left")

    def _build_status(self):
        card = self._card(self.root)
        self.dots: dict[str, tk.Label] = {}
        grid = tk.Frame(card, bg=COL_CARD)
        grid.pack(fill="x")
        rows = list(PORTS.keys()) + [OBS_LABEL]
        for i, name in enumerate(rows):
            dot = tk.Label(grid, text="●", bg=COL_CARD, fg=COL_RED, font=("Segoe UI", 13))
            dot.grid(row=i, column=0, sticky="w", pady=2)
            tk.Label(grid, text=name, bg=COL_CARD, fg=COL_TEXT,
                     font=("Segoe UI", 10)).grid(row=i, column=1, sticky="w", padx=(6, 0))
            self.dots[name] = dot

        sep = tk.Frame(card, bg="#24352b", height=1)
        sep.pack(fill="x", pady=10)

        ipf = tk.Frame(card, bg=COL_CARD)
        ipf.pack(fill="x")
        tk.Label(ipf, text="IP deste PC:", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 10)).pack(side="left")
        self.ip_lbl = tk.Label(ipf, text="…", bg=COL_CARD, fg=COL_GREEN,
                               font=("Consolas", 13, "bold"))
        self.ip_lbl.pack(side="left", padx=(8, 0))
        tk.Button(ipf, text="copiar", command=self._copy_ip, relief="flat",
                  bg=COL_ACCENT, fg="white", font=("Segoe UI", 9),
                  activebackground=COL_GREEN, cursor="hand2").pack(side="left", padx=8)
        self.ip_all_lbl = tk.Label(card, text="", bg=COL_CARD, fg=COL_MUTED,
                                   font=("Consolas", 9))
        self.ip_all_lbl.pack(anchor="w", pady=(4, 0))

    def _btn(self, parent, text, cmd, big=False, tone="accent"):
        bg = {"accent": COL_ACCENT, "green": "#1c8a3a",
              "red": "#8a2b22", "grey": "#2a3a30"}[tone]
        b = tk.Button(parent, text=text, command=cmd, relief="flat", bg=bg,
                      fg="white", cursor="hand2",
                      activebackground=COL_GREEN, activeforeground="black",
                      font=("Segoe UI", 11 if big else 9, "bold" if big else "normal"),
                      padx=12, pady=(10 if big else 6))
        return b

    def _build_main_buttons(self):
        card = self._card(self.root)
        row1 = tk.Frame(card, bg=COL_CARD)
        row1.pack(fill="x")
        self._btn(row1, "▶ INICIAR TUDO", self.start, big=True, tone="green").pack(
            side="left", expand=True, fill="x", padx=(0, 5))
        self._btn(row1, "↻ REINICIAR TUDO", self.restart, big=True, tone="accent").pack(
            side="left", expand=True, fill="x", padx=5)
        self._btn(row1, "■ PARAR TUDO", self.stop, big=True, tone="red").pack(
            side="left", expand=True, fill="x", padx=(5, 0))

        row2 = tk.Frame(card, bg=COL_CARD)
        row2.pack(fill="x", pady=(8, 0))
        self._btn(row2, "abrir Painel do Operador", lambda: self._open(PANEL_URL)).pack(
            side="left", expand=True, fill="x", padx=(0, 5))
        self._btn(row2, "abrir Overlay (pro OBS)", lambda: self._open(OVERLAY_URL)).pack(
            side="left", expand=True, fill="x", padx=(5, 0))

    def _build_rescue(self):
        card = self._card(self.root)
        tk.Label(card, text="RESOLVER PROBLEMAS", bg=COL_CARD, fg=COL_AMBER,
                 font=("Segoe UI", 9, "bold")).pack(anchor="w", pady=(0, 6))
        grid = tk.Frame(card, bg=COL_CARD)
        grid.pack(fill="x")
        items = [
            ("Reiniciar só o servidor", self.restart, "travou o placar / dados não atualizam"),
            ("Limpar cache do Overlay/Painel", self.clear_vite, "tela branca, animação bugada"),
            ("Matar processos travados", self.kill_node, "portas ocupadas, não inicia"),
            ("Reconstruir fotos dos times", self.rebuild_rosters, "faltando/erradas fotos de jogador"),
            ("Zerar placar e estado", self.reset_state, "placar com lixo de teste anterior"),
        ]
        for i, (label, cmd, hint) in enumerate(items):
            r, c = divmod(i, 2)
            cell = tk.Frame(grid, bg=COL_CARD)
            cell.grid(row=r, column=c, sticky="ew", padx=4, pady=4)
            grid.columnconfigure(c, weight=1)
            self._btn(cell, label, cmd, tone="grey").pack(fill="x")
            tk.Label(cell, text=hint, bg=COL_CARD, fg=COL_MUTED,
                     font=("Segoe UI", 8)).pack(anchor="w", pady=(2, 0))

    def _build_log(self):
        f = tk.Frame(self.root, bg=COL_BG)
        f.pack(fill="both", expand=True, padx=12, pady=(0, 12))
        self.log_box = scrolledtext.ScrolledText(
            f, bg="#0a120d", fg="#bfe8c8", insertbackground=COL_TEXT,
            font=("Consolas", 9), relief="flat", height=8, wrap="word")
        self.log_box.pack(fill="both", expand=True)
        self.log_box.configure(state="disabled")

    # ---- log -------------------------------------------------------------- #

    def log(self, msg: str):
        stamp = time.strftime("%H:%M:%S")
        self.logq.put(f"[{stamp}] {msg}")

    def _pump_log(self):
        try:
            while True:
                line = self.logq.get_nowait()
                self.log_box.configure(state="normal")
                self.log_box.insert("end", line.rstrip() + "\n")
                self.log_box.see("end")
                # limita o histórico
                if int(self.log_box.index("end-1c").split(".")[0]) > 800:
                    self.log_box.delete("1.0", "200.0")
                self.log_box.configure(state="disabled")
        except queue.Empty:
            pass
        self.root.after(120, self._pump_log)

    # ---- status --------------------------------------------------------- #

    def _refresh_status(self):
        for name, port in PORTS.items():
            self.dots[name].configure(fg=COL_GREEN if port_alive(port) else COL_RED)
        obs_ok = port_alive(self.obs_port, self.obs_host)
        self.dots[OBS_LABEL].configure(fg=COL_GREEN if obs_ok else COL_AMBER)

        ips = lan_ips()
        self.ip_lbl.configure(text=ips[0])
        self.ip_all_lbl.configure(
            text=("outros: " + ", ".join(ips[1:])) if len(ips) > 1 else "")
        self.root.after(2000, self._refresh_status)

    # ---- ações ---------------------------------------------------------- #

    def _running(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def start(self):
        if self._running():
            self.log("Já está rodando. Use  ↻ REINICIAR  se precisar.")
            return
        npm = npm_cmd()
        if not npm:
            messagebox.showerror("Node.js não encontrado",
                                 "Instale o Node.js (veja INSTALL.md) e abra o painel de novo.")
            return
        stuck = [n for n, p in PORTS.items() if port_alive(p)]
        if stuck:
            self.log(f"Portas ainda ocupadas ({', '.join(stuck)}) — limpando processos presos…")
            self._taskkill_node(quiet=True)
            time.sleep(1.5)

        self.log("Iniciando servidores (npm run dev)…")
        try:
            crewinfo = 0
            if os.name == "nt":
                crewinfo = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP
            self.proc = subprocess.Popen(
                [npm, "run", "dev"],
                cwd=ROOT,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                creationflags=crewinfo,
            )
        except OSError as exc:
            self.log(f"!! Falha ao iniciar: {exc}")
            return
        threading.Thread(target=self._reader, args=(self.proc,), daemon=True).start()
        self.log("Aguarde ~10s até as 3 portas ficarem verdes, depois abra o painel.")

    def _reader(self, proc: subprocess.Popen):
        assert proc.stdout is not None
        for line in proc.stdout:
            self.logq.put(line.rstrip())
        self.logq.put("--- processo de servidores encerrou ---")

    def stop(self, quiet: bool = False):
        if not self._running():
            if not quiet:
                self.log("Nada rodando por aqui.")
            self._taskkill_node(quiet=True)
            return
        if not quiet:
            self.log("Parando servidores…")
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(self.proc.pid)],
                               capture_output=True)
            else:
                self.proc.terminate()
        except OSError:
            pass
        self.proc = None
        # limpa filhos órfãos (vite/tsx) que às vezes sobram
        self._taskkill_node(quiet=True)
        if not quiet:
            self.log("Parado.")

    def restart(self):
        self.log("Reiniciando tudo…")
        self.stop(quiet=True)
        self.root.after(1500, self.start)

    def kill_node(self):
        if not messagebox.askyesno(
                "Matar processos travados",
                "Isso fecha TODOS os processos Node deste PC "
                "(inclusive travados de outras janelas).\n\nContinuar?"):
            return
        self.stop(quiet=True)
        self._taskkill_node()
        self.log("Feito. Clique em  ▶ INICIAR TUDO.")

    def _taskkill_node(self, quiet: bool = False):
        if os.name != "nt":
            return
        out = subprocess.run(["taskkill", "/F", "/IM", "node.exe"], capture_output=True, text=True)
        if not quiet:
            self.log("Processos Node encerrados." if out.returncode == 0
                     else "Nenhum processo Node preso encontrado.")

    def clear_vite(self):
        self.stop(quiet=True)
        n = 0
        for sub in ("overlay", "control-panel"):
            cache = os.path.join(ROOT, sub, "node_modules", ".vite")
            if os.path.isdir(cache):
                shutil.rmtree(cache, ignore_errors=True)
                n += 1
        self.log(f"Cache do Vite limpo ({n} pasta(s)). Iniciando de novo…")
        self.root.after(800, self.start)

    def reset_state(self):
        if not messagebox.askyesno(
                "Zerar placar e estado",
                "Apaga o state.json (placar, relógio, escalações no ar).\n"
                "As escalações salvas nos rascunhos do celular NÃO são afetadas.\n\nContinuar?"):
            return
        p = os.path.join(ROOT, "server", "state.json")
        try:
            if os.path.isfile(p):
                os.remove(p)
                self.log("state.json apagado.")
            else:
                self.log("state.json já não existia.")
        except OSError as exc:
            self.log(f"!! Não consegui apagar: {exc}")
            return
        if self._running():
            self.restart()

    def rebuild_rosters(self):
        node = node_cmd()
        if not node:
            self.log("!! Node.js não encontrado.")
            return
        self.log("Reconstruindo fotos/elencos a partir de  00 - Arquivos…")

        def worker():
            try:
                out = subprocess.run(
                    [node, os.path.join("scripts", "build-rosters.mjs")],
                    cwd=ROOT, capture_output=True, text=True, encoding="utf-8",
                    errors="replace", timeout=600)
                for ln in (out.stdout or "").splitlines()[-25:]:
                    self.logq.put("  " + ln)
                if out.returncode == 0:
                    self.logq.put("Fotos reconstruídas. Reinicie o servidor para carregar.")
                else:
                    self.logq.put("!! build-rosters falhou:")
                    for ln in (out.stderr or "").splitlines()[-10:]:
                        self.logq.put("  " + ln)
            except (OSError, subprocess.TimeoutExpired) as exc:
                self.logq.put(f"!! erro: {exc}")

        threading.Thread(target=worker, daemon=True).start()

    # ---- utilitários --------------------------------------------------- #

    def _open(self, url: str):
        import webbrowser
        webbrowser.open(url)
        self.log(f"abrindo {url}")

    def _copy_ip(self):
        ip = self.ip_lbl.cget("text")
        self.root.clipboard_clear()
        self.root.clipboard_append(ip)
        self.log(f"IP {ip} copiado.")

    def _on_close(self):
        if self._running():
            if not messagebox.askyesno(
                    "Fechar painel",
                    "Os servidores ainda estão rodando.\n"
                    "Fechar o painel também DESLIGA a transmissão.\n\nFechar mesmo assim?"):
                return
            self.stop(quiet=True)
        self.root.destroy()


def main():
    root = tk.Tk()
    try:
        root.tk.call("tk", "scaling", 1.2)
    except tk.TclError:
        pass
    Painel(root)
    root.mainloop()


if __name__ == "__main__":
    main()
