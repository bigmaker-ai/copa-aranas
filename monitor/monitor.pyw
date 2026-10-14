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

import json
import os
import queue
import shutil
import socket
import subprocess
import sys
import threading
import time
import tkinter as tk
import urllib.error
import urllib.request
from tkinter import scrolledtext, messagebox, ttk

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

# fontes Navegador do OBS: (rótulo curto, sufixo depois de :5173)
OBS_LINKS = [
    ("Overlay (tudo)", "/"),
    ("Escalação", "/?view=lineup"),
    ("Arbitragem", "/?view=referee"),
]

API = "http://127.0.0.1:4000"          # servidor de dados
CAM_DOCK_URL = f"{API}/cam-dock"       # doca de câmera pro OBS

# fallback: rodar o servidor sem esbuild (Smart App Control bloqueia o esbuild.exe)
TS_HOOKS = os.path.join(ROOT, "scripts", "ts-hooks.mjs")

# MODO PRODUÇÃO (ícone "Copa Aranãs"): um processo Node só entrega servidor + overlay + painel
# já compilados (app-build/, gerado por "npm run build:app"). Sem Vite/esbuild no dia do jogo.
APP_BUILD_OK = all(os.path.isfile(os.path.join(ROOT, "app-build", d, "index.html")) for d in ("overlay", "painel"))
PREFS_FILE = os.path.join(MONITOR_DIR, "painel-config.json")   # fora do git


def load_prefs() -> dict:
    try:
        with open(PREFS_FILE, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_prefs(p: dict) -> None:
    try:
        with open(PREFS_FILE, "w", encoding="utf-8") as f:
            json.dump(p, f, indent=1)
    except OSError:
        pass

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


def api_get(path: str, timeout: float = 1.5):
    """GET no servidor de dados. Devolve dict, ou None se offline/erro."""
    try:
        req = urllib.request.Request(API + path, headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except (urllib.error.URLError, OSError, ValueError):
        return None


def api_post(path: str, body: dict, timeout: float = 6.0):
    """POST JSON no servidor de dados. Devolve dict, ou None."""
    try:
        data = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            API + path, data=data, method="POST",
            headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except (urllib.error.URLError, OSError, ValueError):
        return None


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
    def __init__(self, root: tk.Tk, auto: bool = False):
        self.root = root
        self.prefs = load_prefs()
        # modo antigo = "npm run dev" (desenvolvedor). Padrão: produção, se tiver o app-build/
        self.modo_antigo = tk.BooleanVar(value=bool(self.prefs.get("modo_antigo")) or not APP_BUILD_OK)
        self._auto_opened = False
        self.proc: subprocess.Popen | None = None
        self.node_proc: subprocess.Popen | None = None   # servidor em modo Node (fallback)
        self.logq: "queue.Queue[str]" = queue.Queue()
        self.obs_host, self.obs_port = obs_target()
        self.cam_rows: list[dict] = []      # linhas da tabela de câmeras
        self.cams_meta: list[dict] = []     # [{id,label}] das câmeras (pro menu de sequências)
        self.obs_inputs: list[str] = []     # nomes das fontes do OBS (pro menu)
        self.obs_media_inputs: list[str] = []  # só as Fontes de Mídia (ffmpeg/vlc)
        self.obs_scenes: list[str] = []     # nomes das cenas do OBS (pro menu de replay)
        self.rep_rows: list[dict] = []      # linhas da tabela de estilos de replay
        self.seq_boxes: list[dict] = []     # blocos de sequência de replay
        self._cams_loaded = False
        self._replay_loaded = False
        self._srv_up = False
        self._obs_connected = False

        root.title("Copa Aranãs — Painel de Controle")
        root.configure(bg=COL_BG)
        root.geometry("800x740")
        root.minsize(640, 480)

        self._build_header()
        self._build_scroll_area()
        self._build_status()
        self._build_main_buttons()
        self._build_obs_links()
        self._build_cams()
        self._build_replay()
        self._build_sequences()
        self._build_rescue()
        self._build_log()

        self.log("Painel pronto. Clique em  ▶ INICIAR TUDO  para subir o sistema.")
        if auto:
            # ícone "Copa Aranãs": abre NA HORA a tela "Ligando a Copa Aranãs…" (ela vira o painel
            # sozinha quando o servidor responder) e liga tudo
            self.root.after(50, self._open_splash)
            self.root.after(300, self.start)
        if not npm_cmd():
            self.log("!! Node.js não encontrado. Instale pelo INSTALL.md antes de iniciar.")

        self._pump_log()
        self._refresh_status()
        self._poll_backend()
        root.protocol("WM_DELETE_WINDOW", self._on_close)

    # ---- construção da tela ------------------------------------------------ #

    def _build_scroll_area(self):
        """Tudo menos o cabeçalho vai dentro de uma área rolável."""
        wrap = tk.Frame(self.root, bg=COL_BG)
        wrap.pack(fill="both", expand=True)
        self._canvas = tk.Canvas(wrap, bg=COL_BG, highlightthickness=0)
        vsb = tk.Scrollbar(wrap, orient="vertical", command=self._canvas.yview)
        self._canvas.configure(yscrollcommand=vsb.set)
        vsb.pack(side="right", fill="y")
        self._canvas.pack(side="left", fill="both", expand=True)
        self.body = tk.Frame(self._canvas, bg=COL_BG)
        self._body_win = self._canvas.create_window((0, 0), window=self.body, anchor="nw")
        self.body.bind(
            "<Configure>",
            lambda e: self._canvas.configure(scrollregion=self._canvas.bbox("all")))
        self._canvas.bind(
            "<Configure>",
            lambda e: self._canvas.itemconfigure(self._body_win, width=e.width))
        self._canvas.bind_all("<MouseWheel>", self._on_wheel)

    def _on_wheel(self, event):
        try:
            self._canvas.yview_scroll(int(-event.delta / 120), "units")
        except tk.TclError:
            pass

    def _card(self, parent=None) -> tk.Frame:
        f = tk.Frame(parent if parent is not None else self.body, bg=COL_CARD, padx=14, pady=12)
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
        card = self._card()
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

        sep2 = tk.Frame(card, bg="#24352b", height=1)
        sep2.pack(fill="x", pady=10)

        lf = tk.Frame(card, bg=COL_CARD)
        lf.pack(fill="x")
        tk.Label(lf, text="Abrir de OUTRO PC / celular:", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 10)).pack(side="left")
        self.link_lbl = tk.Label(lf, text="…", bg=COL_CARD, fg=COL_GREEN,
                                 font=("Consolas", 13, "bold"))
        self.link_lbl.pack(side="left", padx=(8, 0))
        tk.Button(lf, text="copiar link", command=self._copy_link, relief="flat",
                  bg=COL_ACCENT, fg="white", font=("Segoe UI", 9),
                  activebackground=COL_GREEN, cursor="hand2").pack(side="left", padx=(8, 4))
        tk.Button(lf, text="abrir aqui", command=lambda: self._open(self._net_panel_url()),
                  relief="flat", bg=COL_ACCENT, fg="white", font=("Segoe UI", 9),
                  activebackground=COL_GREEN, cursor="hand2").pack(side="left")
        tk.Label(card, text="No outro PC use este endereço (NÃO use \"localhost\") — "
                            "os dois na mesma Wi-Fi.", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 8)).pack(anchor="w", pady=(4, 0))

        cf = tk.Frame(card, bg=COL_CARD)
        cf.pack(fill="x", pady=(6, 0))
        tk.Label(cf, text="Câmera (cinegrafista):", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 10)).pack(side="left")
        self.cam_lbl = tk.Label(cf, text="…", bg=COL_CARD, fg=COL_GREEN,
                                font=("Consolas", 12, "bold"))
        self.cam_lbl.pack(side="left", padx=(8, 0))
        tk.Button(cf, text="copiar", command=self._copy_cam, relief="flat",
                  bg=COL_ACCENT, fg="white", font=("Segoe UI", 9),
                  activebackground=COL_GREEN, cursor="hand2").pack(side="left", padx=8)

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
        card = self._card()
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
            side="left", expand=True, fill="x", padx=5)
        self._btn(row2, "🎬 abrir Replay Studio", self._open_studio).pack(
            side="left", expand=True, fill="x", padx=(5, 0))

        row3 = tk.Frame(card, bg=COL_CARD)
        row3.pack(fill="x", pady=(8, 0))
        tk.Checkbutton(
            row3, text="usar o MODO ANTIGO (desenvolvedor: npm run dev)", variable=self.modo_antigo,
            command=self._toggle_modo, bg=COL_CARD, fg=COL_MUTED, selectcolor=COL_BG,
            activebackground=COL_CARD, font=("Segoe UI", 9), state=("normal" if APP_BUILD_OK else "disabled"),
        ).pack(side="left")
        tk.Label(row3, text=("" if APP_BUILD_OK else "  (sem app-build/: rode npm run build:app)"),
                 bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 8)).pack(side="left")

    def _build_obs_links(self):
        """Uma linha por fonte Navegador do OBS, com link (pelo IP da rede) + copiar/abrir."""
        card = self._card()
        tk.Label(card, text="LINKS PRO OBS (fontes Navegador)", bg=COL_CARD, fg=COL_TEXT,
                 font=("Segoe UI", 10, "bold")).pack(anchor="w")
        tk.Label(card, text="Uma fonte Navegador por linha · 1920×1080 · desmarque "
                            "\"Desligar a fonte quando não estiver visível\". "
                            "A escalação e a arbitragem são links SEPARADOS do overlay.",
                 bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 8), justify="left",
                 wraplength=560).pack(anchor="w", pady=(2, 6))
        self.obs_link_lbls = []
        for text, suffix in OBS_LINKS:
            row = tk.Frame(card, bg=COL_CARD)
            row.pack(fill="x", pady=2)
            tk.Label(row, text=text, bg=COL_CARD, fg=COL_MUTED, width=12, anchor="w",
                     font=("Segoe UI", 9)).pack(side="left")
            tk.Button(row, text="copiar", command=lambda s=suffix: self._copy_overlay(s),
                      relief="flat", bg=COL_ACCENT, fg="white", font=("Segoe UI", 9),
                      activebackground=COL_GREEN, cursor="hand2").pack(side="right", padx=(4, 0))
            tk.Button(row, text="abrir", command=lambda s=suffix: self._open(self._overlay_url(s)),
                      relief="flat", bg="#2a3a30", fg="white", font=("Segoe UI", 9),
                      activebackground=COL_GREEN, cursor="hand2").pack(side="right", padx=(4, 0))
            lbl = tk.Label(row, text="…", bg=COL_CARD, fg=COL_GREEN,
                           font=("Consolas", 10, "bold"), anchor="w")
            lbl.pack(side="left", padx=(6, 0))
            self.obs_link_lbls.append((lbl, suffix))

    def _build_cams(self):
        card = self._card()
        top = tk.Frame(card, bg=COL_CARD)
        top.pack(fill="x")
        self.cam_dot = tk.Label(top, text="●", bg=COL_CARD, fg=COL_RED, font=("Segoe UI", 13))
        self.cam_dot.pack(side="left")
        tk.Label(top, text="CÂMERAS / OBS", bg=COL_CARD, fg=COL_TEXT,
                 font=("Segoe UI", 10, "bold")).pack(side="left", padx=(6, 0))
        self.cam_status_lbl = tk.Label(top, text="ligue o servidor primeiro", bg=COL_CARD,
                                       fg=COL_MUTED, font=("Segoe UI", 9))
        self.cam_status_lbl.pack(side="left", padx=(8, 0))

        # senha do WebSocket do OBS
        pw = tk.Frame(card, bg=COL_CARD)
        pw.pack(fill="x", pady=(8, 0))
        tk.Label(pw, text="senha WebSocket do OBS:", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 9)).pack(side="left")
        self.obs_pw_var = tk.StringVar()
        tk.Entry(pw, textvariable=self.obs_pw_var, show="•", width=22,
                 bg="#0c1512", fg=COL_TEXT, insertbackground=COL_TEXT,
                 relief="flat", font=("Consolas", 10)).pack(side="left", padx=6)
        self._btn(pw, "salvar e conectar", self.save_obs, tone="accent").pack(side="left")

        # tabela de câmeras
        tk.Label(card, text="Câmeras  (grava só a câmera → vira clipe no card Replay):",
                 bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 9)).pack(anchor="w", pady=(10, 2))
        hdr = tk.Frame(card, bg=COL_CARD)
        hdr.pack(fill="x")
        tk.Label(hdr, text="gravar", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 8), width=7, anchor="w").pack(side="left")
        tk.Label(hdr, text="rótulo", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 8), width=17, anchor="w").pack(side="left")
        tk.Label(hdr, text="fonte no OBS", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 8), anchor="w").pack(side="left", padx=(6, 0))
        self.cam_list_frame = tk.Frame(card, bg=COL_CARD)
        self.cam_list_frame.pack(fill="x")

        row = tk.Frame(card, bg=COL_CARD)
        row.pack(fill="x", pady=(8, 0))
        self._btn(row, "+ câmera", self.add_cam_row, tone="grey").pack(side="left", padx=(0, 5))
        self._btn(row, "salvar câmeras", self.save_cams, tone="green").pack(side="left", padx=5)
        self._btn(row, "criar gravadores no OBS", self.setup_cam_filters, tone="accent").pack(
            side="left", padx=5)
        self._btn(row, "conferir", self.check_cam_filters, tone="grey").pack(side="left", padx=5)

        dk = tk.Frame(card, bg=COL_CARD)
        dk.pack(fill="x", pady=(8, 0))
        tk.Label(dk, text="Doca no OBS (Docas → de navegador):", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 8)).pack(side="left")
        tk.Label(dk, text=CAM_DOCK_URL, bg=COL_CARD, fg=COL_GREEN,
                 font=("Consolas", 9, "bold")).pack(side="left", padx=(6, 6))
        tk.Button(dk, text="copiar", command=self._copy_dock_url, relief="flat",
                  bg=COL_ACCENT, fg="white", font=("Segoe UI", 8),
                  activebackground=COL_GREEN, cursor="hand2").pack(side="left")

        ph = tk.Frame(card, bg=COL_CARD)
        ph.pack(fill="x", pady=(4, 0))
        tk.Label(ph, text="Pelo celular (mesma Wi-Fi do PC):", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 8)).pack(side="left")
        self.cam_phone_lbl = tk.Label(ph, text="…", bg=COL_CARD, fg=COL_GREEN,
                                      font=("Consolas", 9, "bold"))
        self.cam_phone_lbl.pack(side="left", padx=(6, 6))
        tk.Button(ph, text="copiar", command=self._copy_cam_phone, relief="flat",
                  bg=COL_ACCENT, fg="white", font=("Segoe UI", 8),
                  activebackground=COL_GREEN, cursor="hand2").pack(side="left")
        tk.Button(ph, text="abrir aqui", command=lambda: self._open(self._cam_url()),
                  relief="flat", bg=COL_ACCENT, fg="white", font=("Segoe UI", 8),
                  activebackground=COL_GREEN, cursor="hand2").pack(side="left", padx=(4, 0))

        self._render_cam_rows([])   # placeholder até carregar do servidor

    # ---- câmeras: tabela dinâmica -------------------------------------- #

    def _render_cam_rows(self, cams: list[dict]):
        for w in self.cam_list_frame.winfo_children():
            w.destroy()
        self.cam_rows = []
        if not cams:
            tk.Label(self.cam_list_frame, text="(nenhuma — clique em \"+ câmera\")",
                     bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 9)).pack(anchor="w")
            return
        for cam in cams:
            self._add_cam_row_widgets(cam)

    def _add_cam_row_widgets(self, cam: dict | None = None):
        cam = cam or {}
        box = tk.Frame(self.cam_list_frame, bg=COL_CARD)
        box.pack(fill="x", pady=(3, 0))
        fr = tk.Frame(box, bg=COL_CARD)
        fr.pack(fill="x")
        on_var = tk.BooleanVar(value=cam.get("enabled", True) is not False)
        lbl_var = tk.StringVar(value=cam.get("label", ""))
        src_var = tk.StringVar(value=cam.get("source", ""))
        rscene_var = tk.StringVar(value=cam.get("replayScene", ""))
        rsrc_var = tk.StringVar(value=cam.get("replaySource", ""))
        cid = cam.get("id", "")

        chk = tk.Frame(fr, bg=COL_CARD, width=52)
        chk.pack(side="left")
        chk.pack_propagate(False)
        tk.Checkbutton(chk, variable=on_var, bg=COL_CARD, activebackground=COL_CARD,
                       selectcolor="#0c1512", bd=0, highlightthickness=0,
                       command=self._toggle_cam).pack(anchor="w")
        tk.Entry(fr, textvariable=lbl_var, width=16, bg="#0c1512", fg=COL_TEXT,
                 insertbackground=COL_TEXT, relief="flat", font=("Segoe UI", 9)).pack(side="left")
        combo = ttk.Combobox(fr, textvariable=src_var, values=self.obs_inputs, width=22,
                             font=("Segoe UI", 9))
        combo.pack(side="left", padx=6)
        tk.Button(fr, text="✕", command=lambda b=box: self._remove_cam_row(b), relief="flat",
                  bg="#3a2320", fg="white", font=("Segoe UI", 9), cursor="hand2",
                  width=2).pack(side="left")
        if cid:
            tk.Label(fr, text=f"/cam?id={cid}", bg=COL_CARD, fg=COL_MUTED,
                     font=("Consolas", 8)).pack(side="left", padx=(8, 0))

        # linha 2: cena de replay própria (opcional)
        fr2 = tk.Frame(box, bg=COL_CARD)
        fr2.pack(fill="x", padx=(52, 0))
        tk.Label(fr2, text="trecho toca na cena:", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 8)).pack(side="left")
        rscene_combo = ttk.Combobox(fr2, textvariable=rscene_var, values=self.obs_scenes,
                                    width=16, font=("Segoe UI", 8))
        rscene_combo.pack(side="left", padx=4)
        tk.Label(fr2, text="fonte", bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 8)).pack(side="left")
        tk.Entry(fr2, textvariable=rsrc_var, width=12, bg="#0c1512", fg=COL_TEXT,
                 insertbackground=COL_TEXT, relief="flat", font=("Segoe UI", 8)).pack(side="left", padx=4)
        tk.Label(fr2, text="(vazio = cena do replay normal)", bg=COL_CARD, fg="#4d6656",
                 font=("Segoe UI", 8)).pack(side="left")

        self.cam_rows.append({
            "frame": box, "enabled": on_var, "label": lbl_var, "source": src_var,
            "combo": combo, "rscene": rscene_var, "rsrc": rsrc_var, "rscene_combo": rscene_combo,
        })

    def _remove_cam_row(self, box):
        self.cam_rows = [r for r in self.cam_rows if r["frame"] is not box]
        box.destroy()

    def add_cam_row(self):
        # tira o placeholder se for a 1ª
        if not self.cam_rows:
            for w in self.cam_list_frame.winfo_children():
                w.destroy()
        self._add_cam_row_widgets()
        if not self.obs_inputs:
            self.log("Dica: a lista de fontes vem do OBS. Conecte o OBS (senha acima) — "
                     "ou digite o nome da fonte na mão no campo.")

    # ---- Replay: cena ao vivo + vinheta + estilos --------------------- #

    def _build_replay(self):
        card = self._card()
        tk.Label(card, text="REPLAY (OBS)", bg=COL_CARD, fg=COL_TEXT,
                 font=("Segoe UI", 10, "bold")).pack(anchor="w")

        # cena + fonte do replay (o mesmo pra todos os botões) — nome EXATO do OBS
        pl = tk.Frame(card, bg=COL_CARD)
        pl.pack(fill="x", pady=(8, 0))
        tk.Label(pl, text="Cena do replay:", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 9)).pack(side="left")
        self.rep_scene_var = tk.StringVar()
        self.rep_scene_combo = ttk.Combobox(pl, textvariable=self.rep_scene_var,
                                            values=self.obs_scenes, width=16, font=("Segoe UI", 9))
        self.rep_scene_combo.pack(side="left", padx=6)
        tk.Label(pl, text="Fonte de Mídia:", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 9)).pack(side="left")
        self.rep_src_var = tk.StringVar()
        self.rep_src_combo = ttk.Combobox(pl, textvariable=self.rep_src_var,
                                          values=self.obs_media_inputs, width=14, font=("Segoe UI", 9))
        self.rep_src_combo.pack(side="left", padx=6)

        cam = tk.Frame(card, bg=COL_CARD)
        cam.pack(fill="x", pady=(4, 0))
        tk.Label(cam, text="Clipes de câmera (🎥 cinegrafista):  cena", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 9)).pack(side="left")
        self.rep_cam_scene_var = tk.StringVar()
        self.rep_cam_scene_combo = ttk.Combobox(cam, textvariable=self.rep_cam_scene_var,
                                                values=self.obs_scenes, width=16, font=("Segoe UI", 9))
        self.rep_cam_scene_combo.pack(side="left", padx=6)
        tk.Label(cam, text="fonte", bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 9)).pack(side="left")
        self.rep_cam_src_var = tk.StringVar()
        self.rep_cam_src_combo = ttk.Combobox(cam, textvariable=self.rep_cam_src_var,
                                              values=self.obs_media_inputs, width=14, font=("Segoe UI", 9))
        self.rep_cam_src_combo.pack(side="left", padx=6)
        tk.Label(card, text="       (vazio = os clipes de câmera tocam na mesma cena do replay acima)",
                 bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 8)).pack(anchor="w")

        live = tk.Frame(card, bg=COL_CARD)
        live.pack(fill="x", pady=(4, 0))
        tk.Label(live, text="Cena \"ao vivo\" (pra onde volta):", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 9)).pack(side="left")
        self.rep_live_var = tk.StringVar()
        self.rep_live_combo = ttk.Combobox(live, textvariable=self.rep_live_var,
                                           values=self.obs_scenes, width=18, font=("Segoe UI", 9))
        self.rep_live_combo.pack(side="left", padx=6)

        vin = tk.Frame(card, bg=COL_CARD)
        vin.pack(fill="x", pady=(4, 0))
        tk.Label(vin, text="Vinheta (opcional):  cena", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 9)).pack(side="left")
        self.rep_vin_scene_var = tk.StringVar()
        self.rep_vin_scene_combo = ttk.Combobox(vin, textvariable=self.rep_vin_scene_var,
                                                values=self.obs_scenes, width=16,
                                                font=("Segoe UI", 9))
        self.rep_vin_scene_combo.pack(side="left", padx=6)
        tk.Label(vin, text="fonte", bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 9)).pack(side="left")
        self.rep_vin_src_var = tk.StringVar()
        tk.Entry(vin, textvariable=self.rep_vin_src_var, width=12, bg="#0c1512", fg=COL_TEXT,
                 insertbackground=COL_TEXT, relief="flat", font=("Segoe UI", 9)).pack(side="left", padx=6)

        tk.Label(card, text="Botões do operador  (velocidade em que começa; o jog muda no ar):",
                 bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 9)).pack(anchor="w", pady=(10, 2))
        hdr = tk.Frame(card, bg=COL_CARD)
        hdr.pack(fill="x")
        for txt, w in (("nome", 18), ("começa a", 8), ("vinheta", 7)):
            tk.Label(hdr, text=txt, bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 8),
                     width=w, anchor="w").pack(side="left", padx=(0, 4))
        self.rep_list_frame = tk.Frame(card, bg=COL_CARD)
        self.rep_list_frame.pack(fill="x")

        row = tk.Frame(card, bg=COL_CARD)
        row.pack(fill="x", pady=(8, 0))
        self._btn(row, "+ botão", self.add_rep_row, tone="grey").pack(side="left", padx=(0, 5))
        self._btn(row, "salvar replay", self.save_replay, tone="green").pack(side="left", padx=5)

        self._render_rep_rows([])   # placeholder até carregar do servidor

    # ---- Sequências de replay (câmera → câmera → cena → encerra) ------- #

    def _build_sequences(self):
        card = self._card()
        tk.Label(card, text="SEQUÊNCIAS DE REPLAY", bg=COL_CARD, fg=COL_TEXT,
                 font=("Segoe UI", 10, "bold")).pack(anchor="w")
        tk.Label(card, text="Cada sequência = 1 botão no operador. Toca os passos em ordem, "
                            "avança sozinho, encerra ao vivo.", bg=COL_CARD, fg=COL_MUTED,
                 font=("Segoe UI", 8)).pack(anchor="w", pady=(2, 6))
        self.seq_list_frame = tk.Frame(card, bg=COL_CARD)
        self.seq_list_frame.pack(fill="x")
        row = tk.Frame(card, bg=COL_CARD)
        row.pack(fill="x", pady=(8, 0))
        self._btn(row, "+ sequência", self.add_seq, tone="grey").pack(side="left", padx=(0, 5))
        self._btn(row, "salvar sequências", self.save_sequences, tone="green").pack(side="left", padx=5)
        self._btn(row, "recarregar", self.reload_sequences, tone="grey").pack(side="left", padx=5)
        self._render_seq_boxes([])

    def _step_choices(self) -> list[str]:
        out = ["Replay gravado (programa)"]
        for c in self.cams_meta:
            out.append(f"Câmera: {c['label']}")
        for s in self.obs_scenes:
            out.append(f"Cena: {s}")
        return out

    def _render_seq_boxes(self, seqs: list[dict]):
        for w in self.seq_list_frame.winfo_children():
            w.destroy()
        self.seq_boxes = []
        if not seqs:
            tk.Label(self.seq_list_frame, text="(nenhuma — clique em \"+ sequência\")",
                     bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 9)).pack(anchor="w")
            return
        for s in seqs:
            self._add_seq_box(s)

    def _add_seq_box(self, s: dict | None = None):
        s = s or {}
        box = tk.Frame(self.seq_list_frame, bg="#0d1712", padx=8, pady=8)
        box.pack(fill="x", pady=4)

        top = tk.Frame(box, bg="#0d1712")
        top.pack(fill="x")
        name_var = tk.StringVar(value=s.get("name", ""))
        tk.Label(top, text="nome", bg="#0d1712", fg=COL_MUTED, font=("Segoe UI", 8)).pack(side="left")
        tk.Entry(top, textvariable=name_var, width=16, bg="#0c1512", fg=COL_TEXT,
                 insertbackground=COL_TEXT, relief="flat", font=("Segoe UI", 9)).pack(side="left", padx=(4, 10))
        scene_var = tk.StringVar(value=s.get("playScene", ""))
        tk.Label(top, text="cena p/ tocar vídeo", bg="#0d1712", fg=COL_MUTED,
                 font=("Segoe UI", 8)).pack(side="left")
        scene_combo = ttk.Combobox(top, textvariable=scene_var, values=self.obs_scenes, width=14,
                                   font=("Segoe UI", 9))
        scene_combo.pack(side="left", padx=4)
        src_var = tk.StringVar(value=s.get("playSource", "ReplayFile"))
        tk.Entry(top, textvariable=src_var, width=11, bg="#0c1512", fg=COL_TEXT,
                 insertbackground=COL_TEXT, relief="flat", font=("Segoe UI", 9)).pack(side="left", padx=4)
        tk.Button(top, text="✕ seq", command=lambda b=box: self._remove_seq_box(b), relief="flat",
                  bg="#3a2320", fg="white", font=("Segoe UI", 8), cursor="hand2").pack(side="right")

        summary = tk.Label(box, text="", bg="#0d1712", fg=COL_TEXT, justify="left",
                           font=("Segoe UI", 8, "bold"), wraplength=560, anchor="w")
        summary.pack(fill="x", pady=(4, 2))

        steps_frame = tk.Frame(box, bg="#0d1712")
        steps_frame.pack(fill="x", pady=(6, 0))

        entry = {"box": box, "name": name_var, "scene": scene_var, "source": src_var,
                 "scene_combo": scene_combo, "steps_frame": steps_frame, "steps": [],
                 "summary": summary}
        self.seq_boxes.append(entry)

        for st in s.get("steps", []):
            self._add_step_row(entry, st)
        self._btn(box, "+ passo", lambda e=entry: self._add_step_row(e), tone="grey").pack(
            anchor="w", pady=(6, 0))
        name_var.trace_add("write", lambda *_a, e=entry: self._refresh_seq_summary(e))
        self._refresh_seq_summary(entry)

    def _refresh_seq_summary(self, entry: dict):
        """linha de leitura 'o que vai tocar', em ordem — pra conferir o que foi salvo."""
        lbl = entry.get("summary")
        if lbl is None or not lbl.winfo_exists():
            return
        parts = []
        for s in entry["steps"]:
            what = s["what"].get().strip()
            if not what:
                parts.append("(passo vazio)")
                continue
            secs = s["secs"].get().strip()
            slow = " lento" if s["slow"].get() else ""
            if what.startswith("Replay gravado"):
                parts.append(f"▶ replay do programa{slow}" + (f" (máx {secs}s)" if secs else ""))
            elif what.startswith("Câmera: "):
                parts.append(f"🎥 {what[8:]}{slow}" + (f" (máx {secs}s)" if secs else ""))
            elif what.startswith("Cena: "):
                parts.append(f"🎬 {what[6:]} ({secs or 4}s)")
        name = entry["name"].get().strip() or "(sem nome)"
        lbl.config(text=f"{name}:  " + ("  →  ".join(parts) if parts else "(nenhum passo)"))

    def _add_step_row(self, entry: dict, st: dict | None = None):
        st = st or {}
        fr = tk.Frame(entry["steps_frame"], bg="#0d1712")
        fr.pack(fill="x", pady=1)
        # texto do combo a partir do passo salvo
        val = ""
        if st.get("kind") == "programa":
            val = "Replay gravado (programa)"
        elif st.get("kind") == "cam":
            lab = next((c["label"] for c in self.cams_meta if c["id"] == st.get("camId")), st.get("camId", ""))
            val = f"Câmera: {lab}"
        elif st.get("kind") == "scene":
            val = f"Cena: {st.get('scene', '')}"
        what_var = tk.StringVar(value=val)
        slow_var = tk.BooleanVar(value=int(st.get("speed", 100)) < 100)
        secs_var = tk.StringVar(value=str(st.get("seconds", "") or ""))
        combo = ttk.Combobox(fr, textvariable=what_var, values=self._step_choices(), width=24,
                             font=("Segoe UI", 9), state="readonly")
        combo.pack(side="left")
        tk.Checkbutton(fr, text="lento", variable=slow_var, bg="#0d1712", fg=COL_MUTED,
                       activebackground="#0d1712", selectcolor="#0c1512", bd=0,
                       highlightthickness=0, font=("Segoe UI", 8)).pack(side="left", padx=6)
        tk.Entry(fr, textvariable=secs_var, width=4, bg="#0c1512", fg=COL_TEXT,
                 insertbackground=COL_TEXT, relief="flat", font=("Segoe UI", 9)).pack(side="left")
        tk.Label(fr, text="s  (cena: fica · vídeo: máx)", bg="#0d1712", fg=COL_MUTED,
                 font=("Segoe UI", 8)).pack(side="left", padx=(3, 0))
        tk.Button(fr, text="✕", command=lambda f=fr, e=entry: self._remove_step_row(e, f),
                  relief="flat", bg="#3a2320", fg="white", font=("Segoe UI", 8), cursor="hand2",
                  width=2).pack(side="right")
        entry["steps"].append(
            {"frame": fr, "what": what_var, "slow": slow_var, "secs": secs_var, "combo": combo})
        for v in (what_var, slow_var, secs_var):
            v.trace_add("write", lambda *_a, e=entry: self._refresh_seq_summary(e))
        self._refresh_seq_summary(entry)

    def _remove_step_row(self, entry: dict, frame):
        entry["steps"] = [s for s in entry["steps"] if s["frame"] is not frame]
        frame.destroy()
        self._refresh_seq_summary(entry)

    def _remove_seq_box(self, box):
        self.seq_boxes = [e for e in self.seq_boxes if e["box"] is not box]
        box.destroy()

    def add_seq(self):
        if not self.seq_boxes:
            for w in self.seq_list_frame.winfo_children():
                w.destroy()
        self._add_seq_box({"playSource": "ReplayFile", "steps": [{}]})

    def save_sequences(self):
        seqs = []
        for e in self.seq_boxes:
            name = e["name"].get().strip()
            steps = []
            for s in e["steps"]:
                what = s["what"].get().strip()
                slow = bool(s["slow"].get())
                secs = s["secs"].get().strip()
                nsec = int(secs) if secs.isdigit() else 0
                if what.startswith("Replay gravado"):
                    st = {"kind": "programa", "speed": 50 if slow else 100}
                    if nsec:
                        st["seconds"] = nsec
                    steps.append(st)
                elif what.startswith("Câmera: "):
                    key = what[len("Câmera: "):]
                    cid = next((c["id"] for c in self.cams_meta
                                if c["label"] == key or c["id"] == key), "")
                    if cid:
                        st = {"kind": "cam", "camId": cid, "speed": 50 if slow else 100}
                        if nsec:
                            st["seconds"] = nsec
                        steps.append(st)
                elif what.startswith("Cena: "):
                    steps.append({"kind": "scene", "scene": what[len("Cena: "):],
                                  "seconds": nsec or 4})
            if name and steps:
                seqs.append({"name": name, "playScene": e["scene"].get().strip(),
                             "playSource": e["source"].get().strip() or "ReplayFile",
                             "steps": steps})
        # avisa o operador se algum passo foi ignorado (combo vazio) — pra não "sumir" calado
        n_rows = sum(len(e["steps"]) for e in self.seq_boxes)
        n_kept = sum(len(s["steps"]) for s in seqs)
        if n_kept < n_rows:
            self.log(f"⚠ {n_rows - n_kept} passo(s) sem escolha foram ignorados.")
        self.log(f"Salvando {len(seqs)} sequência(s)…")
        def worker():
            r = api_post("/api/settings/replay", {"sequences": seqs})
            if r and r.get("ok"):
                self.logq.put("Sequências salvas ✓ (já valem)")
                def done():
                    self._render_seq_boxes(r.get("replay", {}).get("sequences", []))
                    self._refresh_step_combos()
                self.root.after(0, done)
            else:
                self.logq.put("!! não consegui salvar (servidor ligado?)")
        threading.Thread(target=worker, daemon=True).start()

    def reload_sequences(self):
        """rebusca as sequências do servidor e redesenha o card (sem reiniciar o painel).

        útil quando a config foi alterada por fora (outro painel, API, edição do
        runtime-config.json). NÃO mexe nos estilos/cenas de replay — só nas sequências.
        """
        self.log("Recarregando sequências…")
        def worker():
            s = api_get("/api/settings")
            rep = (s or {}).get("replay") if s and s.get("ok") else None
            if rep is None:
                self.logq.put("!! não consegui recarregar (servidor ligado?)")
                return
            seqs = rep.get("sequences", [])
            def done():
                self._render_seq_boxes(seqs)
                self._refresh_step_combos()
                self.log(f"{len(seqs)} sequência(s) recarregada(s) ✓")
            self.root.after(0, done)
        threading.Thread(target=worker, daemon=True).start()

    def _apply_scene_lists(self):
        for w in (getattr(self, "rep_scene_combo", None), getattr(self, "rep_live_combo", None),
                  getattr(self, "rep_vin_scene_combo", None),
                  getattr(self, "rep_cam_scene_combo", None)):
            if w is not None:
                w["values"] = self.obs_scenes
        self._refresh_step_combos()

    def _refresh_step_combos(self):
        """atualiza o menu 'o quê' de cada passo (câmeras + cenas mudaram)."""
        choices = self._step_choices()
        for e in getattr(self, "seq_boxes", []):
            e["scene_combo"]["values"] = self.obs_scenes
            for s in e["steps"]:
                s["combo"]["values"] = choices
                # conserta rótulo de câmera que ficou com o id cru (cams_meta chegou depois)
                cur = s["what"].get()
                if cur.startswith("Câmera: "):
                    key = cur[len("Câmera: "):]
                    lab = next((c["label"] for c in self.cams_meta
                                if c["id"] == key or c["label"] == key), None)
                    if lab and f"Câmera: {lab}" != cur:
                        s["what"].set(f"Câmera: {lab}")
            self._refresh_seq_summary(e)

    def _load_replay_config(self):
        def worker():
            s = api_get("/api/settings")
            def apply():
                rep = (s or {}).get("replay") if s and s.get("ok") else None
                if not rep:
                    return
                self.rep_scene_var.set(rep.get("playScene", ""))
                self.rep_src_var.set(rep.get("playSource", ""))
                self.rep_cam_scene_var.set(rep.get("camScene", ""))
                self.rep_cam_src_var.set(rep.get("camSource", ""))
                self.rep_live_var.set(rep.get("liveScene", ""))
                self.rep_vin_scene_var.set(rep.get("vinhetaScene", ""))
                self.rep_vin_src_var.set(rep.get("vinhetaSource", ""))
                self._render_rep_rows(rep.get("targets", []))
                self._render_seq_boxes(rep.get("sequences", []))
                self._refresh_step_combos()   # conserta rótulos + resumo
                self._replay_loaded = True
            self.root.after(0, apply)
        threading.Thread(target=worker, daemon=True).start()

    def _render_rep_rows(self, targets: list[dict]):
        for w in self.rep_list_frame.winfo_children():
            w.destroy()
        self.rep_rows = []
        if not targets:
            tk.Label(self.rep_list_frame, text="(nenhum — clique em \"+ botão\")",
                     bg=COL_CARD, fg=COL_MUTED, font=("Segoe UI", 9)).pack(anchor="w")
            return
        for t in targets:
            self._add_rep_row_widgets(t)

    def _add_rep_row_widgets(self, t: dict | None = None):
        t = t or {}
        fr = tk.Frame(self.rep_list_frame, bg=COL_CARD)
        fr.pack(fill="x", pady=2)
        name_var = tk.StringVar(value=t.get("name", ""))
        speed_var = tk.StringVar(value=str(t.get("speed", 100)))
        vin_var = tk.BooleanVar(value=t.get("vinheta", False) is True)
        tk.Entry(fr, textvariable=name_var, width=18, bg="#0c1512", fg=COL_TEXT,
                 insertbackground=COL_TEXT, relief="flat", font=("Segoe UI", 9)).pack(side="left", padx=(0, 4))
        ttk.Combobox(fr, textvariable=speed_var, values=["25", "40", "50", "65", "80", "100"],
                     width=6, font=("Segoe UI", 9), state="readonly").pack(side="left", padx=(0, 4))
        tk.Checkbutton(fr, variable=vin_var, bg=COL_CARD, activebackground=COL_CARD,
                       selectcolor="#0c1512", bd=0, highlightthickness=0).pack(side="left", padx=(6, 0))
        tk.Button(fr, text="✕", command=lambda f=fr: self._remove_rep_row(f), relief="flat",
                  bg="#3a2320", fg="white", font=("Segoe UI", 9), cursor="hand2",
                  width=2).pack(side="left", padx=(10, 0))
        self.rep_rows.append({"frame": fr, "name": name_var, "speed": speed_var, "vinheta": vin_var})

    def _remove_rep_row(self, frame):
        self.rep_rows = [r for r in self.rep_rows if r["frame"] is not frame]
        frame.destroy()

    def add_rep_row(self):
        if not self.rep_rows:
            for w in self.rep_list_frame.winfo_children():
                w.destroy()
        self._add_rep_row_widgets({"speed": 100})

    def save_replay(self):
        targets = []
        for r in self.rep_rows:
            name = r["name"].get().strip()
            if not name:
                continue
            targets.append({
                "name": name,
                "speed": int(r["speed"].get() or 100),
                "vinheta": bool(r["vinheta"].get()),
            })
        body = {
            "playScene": self.rep_scene_var.get().strip(),
            "playSource": self.rep_src_var.get().strip(),
            "camScene": self.rep_cam_scene_var.get().strip(),
            "camSource": self.rep_cam_src_var.get().strip(),
            "liveScene": self.rep_live_var.get().strip(),
            "vinhetaScene": self.rep_vin_scene_var.get().strip(),
            "vinhetaSource": self.rep_vin_src_var.get().strip(),
            "targets": targets,
        }
        self.log(f"Salvando replay: cena {body['playScene']}/{body['playSource']} + "
                 f"{len(targets)} botão(ões)…")
        def worker():
            r = api_post("/api/settings/replay", body)
            if r and r.get("ok"):
                self.logq.put("Replay salvo ✓ (já vale)")
                self.root.after(0, lambda: self._render_rep_rows(r.get("replay", {}).get("targets", [])))
            else:
                self.logq.put("!! não consegui salvar (servidor ligado?)")
        threading.Thread(target=worker, daemon=True).start()

    def _build_rescue(self):
        card = self._card()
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
        f = tk.Frame(self.body, bg=COL_BG)
        f.pack(fill="x", padx=12, pady=(0, 12))
        self.log_box = scrolledtext.ScrolledText(
            f, bg="#0a120d", fg="#bfe8c8", insertbackground=COL_TEXT,
            font=("Consolas", 9), relief="flat", height=10, wrap="word")
        self.log_box.pack(fill="x")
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
        # vigia do servidor: religa aqui (thread da janela), não na thread que lê a saída
        if getattr(self, "_restart_at", 0) and time.time() >= self._restart_at:
            self._restart_at = 0
            self._auto_restart()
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
        self.link_lbl.configure(text=self._net_panel_url())
        self.cam_lbl.configure(text=self._cam_url())
        for lbl, suffix in getattr(self, "obs_link_lbls", []):
            lbl.configure(text=self._overlay_url(suffix))
        self.cam_phone_lbl.configure(text=self._cam_url())

        # câmeras / OBS (o estado real é atualizado por _poll_backend, numa thread)
        if not self._srv_up:
            self.cam_dot.configure(fg=COL_RED)
            self.cam_status_lbl.configure(text="ligue o servidor primeiro")
        elif self._obs_connected:
            self.cam_dot.configure(fg=COL_GREEN)
            self.cam_status_lbl.configure(text="OBS conectado")
        else:
            self.cam_dot.configure(fg=COL_AMBER)
            self.cam_status_lbl.configure(text="servidor ok — OBS não conectou (confira a senha)")

        self.root.after(2000, self._refresh_status)

    def _poll_backend(self):
        """Fora da thread da UI: pergunta ao servidor se o OBS está conectado."""
        def worker():
            st = api_get("/api/obs/status", timeout=1.2)
            up = st is not None
            conn = bool(st and st.get("connected"))
            inputs = media = scenes = None
            if conn:
                r = api_get("/api/obs/inputs", timeout=1.5)
                if r and r.get("ok"):
                    items = r.get("inputs", [])
                    inputs = [i["name"] for i in items]
                    media = [i["name"] for i in items
                             if i.get("kind") in ("ffmpeg_source", "vlc_source")]
                r = api_get("/api/obs/scenes", timeout=1.5)
                if r and r.get("ok"):
                    scenes = list(r.get("scenes", []))

            def apply():
                first_up = up and not self._srv_up
                obs_just_connected = conn and not self._obs_connected
                self._srv_up = up
                self._obs_connected = conn
                if first_up and not self._cams_loaded:
                    self._load_cam_config()
                    # rede de segurança: se as câmeras não carregarem, carrega o replay assim mesmo
                    self.root.after(10000, lambda: self._replay_loaded or self._load_replay_config())
                # o replay carrega DEPOIS das câmeras (senão os passos "Câmera: X" das
                # sequências aparecem com o id cru e somem ao salvar)
                if self._srv_up and self._cams_loaded and not self._replay_loaded:
                    self._load_replay_config()
                if inputs is not None and (obs_just_connected or inputs != self.obs_inputs):
                    self.obs_inputs = inputs
                    self.obs_media_inputs = media or []
                    for row in self.cam_rows:
                        row["combo"]["values"] = self.obs_inputs
                    for w in (getattr(self, "rep_src_combo", None),
                              getattr(self, "rep_cam_src_combo", None)):
                        if w is not None:
                            w["values"] = self.obs_media_inputs
                if scenes is not None and (obs_just_connected or scenes != self.obs_scenes):
                    self.obs_scenes = scenes
                    for row in self.cam_rows:
                        if "rscene_combo" in row:
                            row["rscene_combo"]["values"] = self.obs_scenes
                    self._apply_scene_lists()
            self.root.after(0, apply)
        threading.Thread(target=worker, daemon=True).start()
        self.root.after(3000, self._poll_backend)

    # ---- ações ---------------------------------------------------------- #

    def _running(self) -> bool:
        return (self.proc is not None and self.proc.poll() is None) or self._node_running()

    def _node_running(self) -> bool:
        return self.node_proc is not None and self.node_proc.poll() is None

    def start(self):
        self._stopping = False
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
            self.log(f"Portas ainda ocupadas ({', '.join(stuck)}) — fechando o que sobrou da Copa…")
            self._taskkill_node(quiet=True)
            time.sleep(1.5)
            for n, p in PORTS.items():
                if port_alive(p):
                    who = self._port_owner(p)
                    nome = "Big Editor" if "big editor" in who.lower() else (who[:80] or "outro programa")
                    self.log(f"!! a porta {p} ({n}) está sendo usada por: {nome}. Feche esse programa "
                             f"antes do jogo — senão o {n.lower()} da Copa não abre.")
        # OBS junto (se a opção estiver ligada)
        if self.prefs.get("abrir_obs", True):
            threading.Thread(target=self._ensure_obs, daemon=True).start()

        if not self.modo_antigo.get():
            self._npm_install_if_needed(npm)
            self._start_prod()
            return

        if not self._esbuild_ok():
            self.log("!! O Windows (Smart App Control) está bloqueando o esbuild.")
            self.log("   Subindo SÓ o servidor (:4000) pelo Node. Overlay e Painel precisam")
            self.log("   do Smart App Control desligado — veja INSTALL.md.")
            self._start_server_node()
            return

        self._npm_install_if_needed(npm)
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
        # se o esbuild estiver bloqueado (Smart App Control), o servidor não sobe pelo npm;
        # depois de 14s sem a porta 4000, sobe SÓ o servidor pelo Node (modo de emergência)
        self.root.after(14000, self._server_fallback_check)

    def _npm_install_if_needed(self, npm):
        """PC novo ou depois de um git pull com pacote novo: instala as dependências do Node
        sozinho. Decide pelo CONTEÚDO do package-lock.json (ignorando fim de linha), não pela
        data — o git mexe na data/fim de linha e isso reinstalaria à toa.
        As bibliotecas Python (impedimento 3D, ouvinte do narrador) o servidor instala sozinho."""
        import hashlib
        nm = os.path.join(ROOT, "node_modules")
        lock = os.path.join(ROOT, "package-lock.json")
        try:
            with open(lock, "rb") as f:
                digest = hashlib.sha1(f.read().replace(b"\r\n", b"\n")).hexdigest()
        except OSError:
            digest = ""
        if os.path.isdir(nm) and (not digest or self.prefs.get("npm_lock") in (digest, None)):
            if digest and self.prefs.get("npm_lock") is None:
                # 1ª vez com esta versão do painel e node_modules já existe: só anota
                self.prefs["npm_lock"] = digest
                save_prefs(self.prefs)
            return
        self.log("Instalando dependências (npm install) — só na primeira vez / depois de atualizar…")
        try:
            flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
            r = subprocess.run([npm, "install", "--no-audit", "--no-fund"], cwd=ROOT, capture_output=True,
                               text=True, encoding="utf-8", errors="replace", creationflags=flags, timeout=1800)
            if r.returncode == 0:
                self.prefs["npm_lock"] = digest
                save_prefs(self.prefs)
                self.log("npm install ok")
            else:
                self.log("!! npm install falhou: " + (r.stderr or r.stdout)[-300:])
        except Exception as e:  # noqa: BLE001
            self.log(f"!! npm install falhou: {e}")

    def _esbuild_ok(self) -> bool:
        """Testa se o esbuild roda (o Smart App Control bloqueia o .exe dele)."""
        node = node_cmd()
        if not node:
            return True
        try:
            flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
            r = subprocess.run(
                [node, "-e", "require('esbuild').transformSync('const x=1')"],
                cwd=ROOT, capture_output=True, timeout=20, creationflags=flags)
            return r.returncode == 0
        except (OSError, subprocess.TimeoutExpired):
            return False

    def _open_studio(self):
        """Replay Studio numa janela própria (Edge/Chrome em modo app), como o REPLAY-STUDIO.bat"""
        url = "http://127.0.0.1:4000/replay-studio"
        cands = [
            os.path.expandvars(r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
            os.path.expandvars(r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),
            os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
            os.path.expandvars(r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
            os.path.expandvars(r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"),
        ]
        br = next((c for c in cands if os.path.isfile(c)), None)
        if br:
            subprocess.Popen([br, f"--app={url}", "--window-size=1500,900"])
        else:
            self._open(url)
        self.log("Replay Studio aberto.")

    def _toggle_modo(self):
        self.prefs["modo_antigo"] = bool(self.modo_antigo.get())
        save_prefs(self.prefs)
        self.log("Modo " + ("ANTIGO (npm run dev)" if self.modo_antigo.get() else "PRODUÇÃO (um processo só)")
                 + " — vale no próximo  ▶ INICIAR / ↻ REINICIAR.")

    def _start_prod(self):
        """servidor + overlay + painel compilados num processo Node só (sem esbuild)"""
        node = node_cmd()
        if not node or not os.path.isfile(TS_HOOKS):
            self.log("!! não achei o Node ou o scripts/ts-hooks.mjs.")
            return
        try:
            flags = 0
            if os.name == "nt":
                flags = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP
            env = dict(os.environ, SERVE_APP="1")
            self.node_proc = subprocess.Popen(
                [node, "--experimental-transform-types", "--no-warnings", "--loader",
                 "../scripts/ts-hooks.mjs", "src/index.ts"],
                cwd=os.path.join(ROOT, "server"), env=env,
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                text=True, encoding="utf-8", errors="replace", bufsize=1, creationflags=flags)
        except OSError as exc:
            self.log(f"!! falhou ao iniciar: {exc}")
            return
        threading.Thread(target=self._reader, args=(self.node_proc,), daemon=True).start()
        self.log("Iniciando (modo produção: servidor + overlay + painel num processo só)…")

    def _open_splash(self):
        """tela de abertura local (abre na hora, sem esperar o servidor) — mostra cada etapa e
        vira o painel do operador quando estiver pronto"""
        page = os.path.join(MONITOR_DIR, "abrindo.html")
        self._auto_opened = True
        if port_alive(5174):
            self._open(PANEL_URL + "/?tab=preparar")
        elif os.path.isfile(page):
            import pathlib
            self._open(pathlib.Path(page).as_uri())
        else:
            self._auto_opened = False
            self.root.after(2500, self._auto_open_panel)

    def show_again(self):
        """clicaram no atalho de novo com tudo aberto: traz a janela e o painel pra frente"""
        try:
            self.root.deiconify()
            self.root.lift()
            self.root.attributes("-topmost", True)
            self.root.after(400, lambda: self.root.attributes("-topmost", False))
            self.root.focus_force()
        except tk.TclError:
            pass
        self.log("O Copa Aranãs já estava aberto — trazendo a janela e o painel pra frente.")
        if not self._running():
            self.start()
        self._open_splash()

    def _auto_open_panel(self, tries: int = 0):
        """abre o painel do operador na aba Preparar assim que ele responder"""
        if self._auto_opened:
            return
        if port_alive(5174):
            self._auto_opened = True
            self._open(PANEL_URL + "/?tab=preparar")
            self.log("Painel do operador aberto na lista  ✅ Preparar o jogo.")
        elif tries < 60:
            self.root.after(1000, lambda: self._auto_open_panel(tries + 1))

    def _server_fallback_check(self):
        if port_alive(4000) or self._node_running():
            return
        self.log("Servidor não subiu pelo npm (esbuild bloqueado pelo Windows?) — "
                 "subindo só o servidor pelo Node.")
        self._start_server_node()

    def _start_server_node(self):
        node = node_cmd()
        if not node or not os.path.isfile(TS_HOOKS):
            self.log("!! não achei o Node ou o scripts/ts-hooks.mjs.")
            return
        try:
            flags = 0
            if os.name == "nt":
                flags = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP
            self.node_proc = subprocess.Popen(
                [node, "--experimental-transform-types", "--loader",
                 "../scripts/ts-hooks.mjs", "src/index.ts"],
                cwd=os.path.join(ROOT, "server"),
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                text=True, encoding="utf-8", errors="replace", bufsize=1, creationflags=flags)
        except OSError as exc:
            self.log(f"!! falhou o modo Node: {exc}")
            return
        threading.Thread(target=self._reader, args=(self.node_proc,), daemon=True).start()
        self.log("Servidor no ar em modo Node (só o :4000 — overlay/painel precisam do esbuild).")

    def _reader(self, proc: subprocess.Popen):
        assert proc.stdout is not None
        for line in proc.stdout:
            self.logq.put(line.rstrip())
        self.logq.put("--- processo de servidores encerrou ---")
        # caiu sozinho (ninguém mandou parar): religa em 3 s — no máximo 5 vezes em 10 min
        if not getattr(self, "_stopping", False) and proc in (self.proc, self.node_proc):
            now = time.time()
            self._crashes = [t for t in getattr(self, "_crashes", []) if now - t < 600] + [now]
            if len(self._crashes) <= 5:
                self.logq.put(f"!! o servidor fechou sozinho — religando em 3 s ({len(self._crashes)}ª vez em 10 min)…")
                self._restart_at = now + 3  # a janela (thread principal) religa no _pump_log
            else:
                self.logq.put("!! o servidor caiu 5 vezes em 10 min — não vou religar sozinho. Veja server/logs/erros.log e clique em REINICIAR.")

    def _auto_restart(self):
        if getattr(self, "_stopping", False):
            return
        self.proc = None
        self.node_proc = None
        self.start()

    def stop(self, quiet: bool = False):
        self._stopping = True  # parada pedida: o vigia não religa
        if not self._running():
            if not quiet:
                self.log("Nada rodando por aqui.")
            self._taskkill_node(quiet=True)
            return
        if not quiet:
            self.log("Parando servidores…")
        for proc in (self.proc, self.node_proc):
            if proc is None or proc.poll() is not None:
                continue
            try:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                                   capture_output=True)
                else:
                    proc.terminate()
            except OSError:
                pass
        self.proc = None
        self.node_proc = None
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
        """encerra SÓ os processos Node da Copa (os que rodam desta pasta / o servidor ts-hooks) —
        nunca o Big Editor, o Adobe ou outro programa que use Node"""
        if os.name != "nt":
            return
        ps = ("$r = '" + ROOT.replace("'", "''") + "'; $n = 0; "
              "Get-CimInstance Win32_Process -Filter \"name='node.exe'\" | "
              "Where-Object { $_.CommandLine -and ($_.CommandLine -like \"*$r*\" -or $_.CommandLine -match 'ts-hooks') } | "
              "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $n++ }; $n")
        out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True,
                             creationflags=subprocess.CREATE_NO_WINDOW)
        n = (out.stdout or "0").strip().splitlines()[-1:] or ["0"]
        if not quiet:
            self.log(f"Processos da Copa encerrados: {n[0]}." if n[0] != "0" else "Nenhum processo da Copa preso.")

    def _port_owner(self, port: int) -> str:
        """nome do programa que está usando a porta (pra avisar quando não é a Copa)"""
        try:
            ps = (f"$c = Get-NetTCPConnection -LocalPort {port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; "
                  "if ($c) { $p = Get-CimInstance Win32_Process -Filter \"ProcessId=$($c.OwningProcess)\"; $p.CommandLine }")
            out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True,
                                 timeout=10, creationflags=subprocess.CREATE_NO_WINDOW)
            return (out.stdout or "").strip()
        except Exception:  # noqa: BLE001
            return ""

    # ---- OBS: abre junto (ou troca o "OBS fantasma" — aberto sem janela e sem responder) ---- #
    def _obs_exe(self) -> str | None:
        for c in (r"%ProgramFiles%\obs-studio\bin\64bit\obs64.exe", r"%ProgramFiles(x86)%\obs-studio\bin\64bit\obs64.exe",
                  r"%ProgramFiles%\Steam\steamapps\common\OBS Studio\bin\64bit\obs64.exe"):
            f = os.path.expandvars(c)
            if os.path.isfile(f):
                return f
        return None

    def _obs_running(self) -> bool:
        out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq obs64.exe", "/NH"], capture_output=True, text=True,
                             creationflags=subprocess.CREATE_NO_WINDOW)
        return "obs64.exe" in (out.stdout or "").lower()

    def _launch_obs(self):
        exe = self._obs_exe()
        if not exe:
            self.log("!! não achei o OBS instalado — abra ele você mesmo.")
            return
        # --disable-shutdown-check: não pergunta do "modo de segurança" depois de fechar à força
        subprocess.Popen([exe, "--disable-shutdown-check"], cwd=os.path.dirname(exe))
        self.log("OBS aberto.")

    def _ensure_obs(self):
        """roda numa thread: OBS fechado → abre; aberto mas sem responder por 25 s (fantasma) → troca"""
        host, port = obs_target()
        if not self._obs_running():
            self.log("Abrindo o OBS…")
            self.root.after(0, self._launch_obs)
            return
        for _ in range(25):
            if port_alive(port, host):
                self.log("OBS já aberto e respondendo.")
                return
            time.sleep(1)
        self.log("O OBS está aberto mas não responde (\"OBS fantasma\") — fechando e abrindo de novo…")
        subprocess.run(["taskkill", "/F", "/IM", "obs64.exe"], capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
        time.sleep(3)
        if self._obs_running():
            self.log("!! não consegui fechar o OBS (está como administrador?). Feche no Gerenciador de Tarefas.")
            return
        self.root.after(0, self._launch_obs)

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

    # ---- câmeras / OBS: ações ---------------------------------------- #

    def _load_cam_config(self):
        """Puxa a config atual do servidor (roda numa thread)."""
        def worker():
            s = api_get("/api/settings")
            inp = api_get("/api/obs/inputs")
            def apply():
                if inp and inp.get("ok"):
                    self.obs_inputs = [i["name"] for i in inp.get("inputs", [])]
                    for r in self.cam_rows:
                        r["combo"]["values"] = self.obs_inputs
                if s and s.get("ok"):
                    self.obs_pw_var.set(s.get("obs", {}).get("password", ""))
                    cams = s.get("cams", [])
                    self.cams_meta = [{"id": c["id"], "label": c["label"]} for c in cams]
                    self._render_cam_rows(cams)
                    self._refresh_step_combos()
                    self._cams_loaded = True
                else:
                    self.log("Câmeras: servidor não respondeu — ligue o servidor primeiro.")
            self.root.after(0, apply)
        threading.Thread(target=worker, daemon=True).start()

    def save_obs(self):
        pw = self.obs_pw_var.get()
        self.log("Salvando senha do OBS e reconectando…")
        def worker():
            r = api_post("/api/settings/obs", {"password": pw})
            if r and r.get("ok"):
                self.logq.put("OBS conectado ✓" if r.get("connected")
                              else f"OBS ainda não conectou: {r.get('error', '')}")
            else:
                self.logq.put("!! não consegui salvar (servidor ligado?)")
        threading.Thread(target=worker, daemon=True).start()

    def _collect_cams(self) -> list[dict]:
        out = []
        for r in self.cam_rows:
            label = r["label"].get().strip()
            source = r["source"].get().strip()
            if not (label or source):
                continue
            cam = {
                "label": label or source,
                "source": source or label,
                "enabled": bool(r["enabled"].get()),
            }
            rscene = r["rscene"].get().strip()
            if rscene:
                cam["replayScene"] = rscene
                cam["replaySource"] = r["rsrc"].get().strip() or "ReplayFile"
            out.append(cam)
        return out

    def _toggle_cam(self):
        """Marcou/desmarcou o "gravar" de uma câmera — salva na hora, sem re-desenhar a tabela."""
        cams = self._collect_cams()
        on = sum(1 for c in cams if c.get("enabled"))
        def worker():
            r = api_post("/api/settings/cams", {"cams": cams})
            if r and r.get("ok"):
                self.logq.put(f"câmeras: {on}/{len(cams)} marcadas pra gravar ✓")
        threading.Thread(target=worker, daemon=True).start()

    def save_cams(self):
        cams = self._collect_cams()
        self.log(f"Salvando {len(cams)} câmera(s)…")
        def worker():
            r = api_post("/api/settings/cams", {"cams": cams})
            if r and r.get("ok"):
                self.logq.put("Câmeras salvas ✓ (já valem — sem reiniciar)")
                self.root.after(0, lambda: self._render_cam_rows(r.get("cams", [])))
            else:
                self.logq.put("!! não consegui salvar (servidor ligado?)")
        threading.Thread(target=worker, daemon=True).start()

    def setup_cam_filters(self):
        if not self._collect_cams():
            self.log("Cadastre e salve as câmeras primeiro.")
            return
        self.log("Criando os filtros \"Gravar\" no OBS…")
        def worker():
            r = api_post("/api/settings/cams/setup", {})
            if r and r.get("ok"):
                for res in r.get("results", []):
                    mark = "✓" if res.get("ok") else "✗"
                    self.logq.put(f"  {mark} {res.get('source')}: {res.get('note')}")
                self.logq.put("Confira no OBS: filtro \"Gravar\" → Modo \"Sempre\" + Encoder NVENC.")
            else:
                self.logq.put("!! falhou (servidor e OBS ligados? plugin obs-source-record instalado?)")
        threading.Thread(target=worker, daemon=True).start()

    def check_cam_filters(self):
        cams = api_get("/api/settings")
        ids = [c["id"] for c in (cams or {}).get("cams", [])]
        if not ids:
            self.log("Cadastre e salve as câmeras primeiro.")
            return
        self.log("Conferindo os filtros de gravação…")
        def worker():
            for cid in ids:
                d = api_get(f"/api/cam/{cid}/check")
                if not d:
                    self.logq.put(f"  {cid}: sem resposta")
                elif d.get("ok"):
                    self.logq.put(
                        f"  {d.get('source')}: filtro \"{d.get('filter')}\" · "
                        f"modo {d.get('mode')} · pasta {d.get('path')}")
                    self.logq.put(f"     → {d.get('hint')}")
                else:
                    self.logq.put(f"  {cid}: {d.get('hint') or d.get('error')}")
        threading.Thread(target=worker, daemon=True).start()

    def _copy_dock_url(self):
        self.root.clipboard_clear()
        self.root.clipboard_append(CAM_DOCK_URL)
        self.log(f"{CAM_DOCK_URL} copiado — cole em: OBS → Docas → Docas de navegador personalizadas.")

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

    def _net_panel_url(self) -> str:
        """URL do Painel do Operador pelo IP da rede (pra abrir de outro PC)."""
        ip = self.ip_lbl.cget("text")
        if ip and ip[0].isdigit():
            return f"http://{ip}:{PORTS['Painel do operador']}"
        return PANEL_URL

    def _copy_link(self):
        url = self._net_panel_url()
        self.root.clipboard_clear()
        self.root.clipboard_append(url)
        self.log(f"Link {url} copiado — cole no navegador do OUTRO PC (não use localhost).")

    def _overlay_url(self, suffix: str = "/") -> str:
        """URL do overlay (fonte Navegador do OBS) pelo IP da rede."""
        ip = self.ip_lbl.cget("text")
        host = ip if (ip and ip[0].isdigit()) else "localhost"
        return f"http://{host}:{PORTS['Overlay (vai no OBS)']}{suffix}"

    def _copy_overlay(self, suffix: str):
        url = self._overlay_url(suffix)
        self.root.clipboard_clear()
        self.root.clipboard_append(url)
        self.log(f"{url} copiado — cole numa fonte Navegador do OBS (1920×1080).")

    def _cam_url(self) -> str:
        """URL da página do cinegrafista (celular)."""
        ip = self.ip_lbl.cget("text")
        if ip and ip[0].isdigit():
            return f"http://{ip}:{PORTS['Servidor (dados)']}/cam"
        return f"http://localhost:{PORTS['Servidor (dados)']}/cam"

    def _copy_cam(self):
        url = self._cam_url()
        self.root.clipboard_clear()
        self.root.clipboard_append(url)
        self.log(f"Link da câmera {url} copiado — mande pro operador de câmera (abre no navegador do celular).")

    _copy_cam_phone = _copy_cam

    def _on_close(self):
        if self._running():
            if not messagebox.askyesno(
                    "Fechar painel",
                    "Os servidores ainda estão rodando.\n"
                    "Fechar o painel também DESLIGA a transmissão.\n\nFechar mesmo assim?"):
                return
            self.stop(quiet=True)
        self.root.destroy()


SINGLE_PORT = 47391  # trava de "uma janela só"


def main():
    # UMA cópia só: se já estiver aberto, o 2º clique só avisa a 1ª (que traz a janela e o painel
    # pra frente) e fecha — duas cópias brigariam pelos servidores
    lock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        lock.bind(("127.0.0.1", SINGLE_PORT))
        lock.listen(4)
    except OSError:
        try:
            with socket.create_connection(("127.0.0.1", SINGLE_PORT), timeout=2) as c:
                c.sendall(b"show")
        except OSError:
            pass
        return

    root = tk.Tk()
    try:
        root.tk.call("tk", "scaling", 1.2)
    except tk.TclError:
        pass
    # aparece NA HORA (montar a tela inteira leva um instante)
    root.title("Copa Aranãs — abrindo…")
    root.configure(bg=COL_BG)
    root.geometry("800x740")
    splash = tk.Label(root, text="⚽  Abrindo a Copa Aranãs…", bg=COL_BG, fg="#e8f5ec", font=("Segoe UI", 20, "bold"))
    splash.pack(expand=True)
    root.update()
    splash.destroy()
    app = Painel(root, auto="--auto" in sys.argv)

    pending = {"show": False}

    def listen():
        while True:
            try:
                conn, _ = lock.accept()
                with conn:
                    if conn.recv(16).startswith(b"show"):
                        pending["show"] = True
            except OSError:
                return

    threading.Thread(target=listen, daemon=True).start()

    def poll_show():
        if pending["show"]:
            pending["show"] = False
            app.show_again()
        root.after(300, poll_show)

    root.after(300, poll_show)
    root.mainloop()


if __name__ == "__main__":
    main()
