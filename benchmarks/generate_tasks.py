"""Generate the frozen synthetic benchmark task set (30 screenshots)."""

from __future__ import annotations

import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

BASE = Path(__file__).resolve().parent
TASKS_DIR = BASE / "tasks"
WIDTH, HEIGHT = 1280, 820
ACCENTS = ["#426f50", "#3b6ea5", "#8a5a44", "#6b4f9a", "#2f7b78", "#b4533c"]

TASKS = [
    {"id": "t01", "title": "Q4 Revenue Dashboard", "url": "acme.example/revenue", "layout": "dashboard", "variant": "kpi", "category": "analytics", "keywords": ["revenue", "dashboard"]},
    {"id": "t02", "title": "Weekly Sales Report", "url": "acme.example/sales", "layout": "dashboard", "variant": "kpi", "category": "analytics", "keywords": ["sales", "report"]},
    {"id": "t03", "title": "Monthly Expense Tracker", "url": "acme.example/expenses", "layout": "dashboard", "variant": "kpi", "category": "analytics", "keywords": ["expense", "budget"]},
    {"id": "t04", "title": "Python Sorting Script", "url": "code.example/sort.py", "layout": "code", "variant": "python", "category": "code", "keywords": ["python", "script", "code"]},
    {"id": "t05", "title": "Pull Request #248", "url": "git.example/pulls/248", "layout": "code", "variant": "diff", "category": "code", "keywords": ["pull", "review", "merge"]},
    {"id": "t06", "title": "Deployment Terminal", "url": "shell.example/deploy", "layout": "code", "variant": "terminal", "category": "code", "keywords": ["deploy", "terminal", "shell"]},
    {"id": "t07", "title": "Team Standup Notes", "url": "docs.example/standup", "layout": "document", "variant": "notes", "category": "document", "keywords": ["standup", "meeting", "notes"]},
    {"id": "t08", "title": "Banana Pancake Recipe", "url": "recipes.example/pancakes", "layout": "document", "variant": "recipe", "category": "document", "keywords": ["pancake", "recipe"]},
    {"id": "t09", "title": "How the Web Works", "url": "learn.example/web", "layout": "document", "variant": "article", "category": "document", "keywords": ["web", "internet", "article"]},
    {"id": "t10", "title": "Inbox — 4 New Messages", "url": "mail.example/inbox", "layout": "list", "variant": "email", "category": "email", "keywords": ["inbox", "email", "messages"]},
    {"id": "t11", "title": "Customer Chat", "url": "chat.example/thread", "layout": "chat", "variant": "chat", "category": "chat", "keywords": ["chat", "customer", "conversation"]},
    {"id": "t12", "title": "Invoice #1042", "url": "billing.example/invoice/1042", "layout": "list", "variant": "invoice", "category": "invoice", "keywords": ["invoice", "billing"]},
    {"id": "t13", "title": "Sign in to Acme", "url": "acme.example/login", "layout": "form", "variant": "login", "category": "login", "keywords": ["sign-in", "signin", "login"]},
    {"id": "t14", "title": "Checkout", "url": "shop.example/checkout", "layout": "form", "variant": "checkout", "category": "checkout", "keywords": ["checkout", "payment", "cart"]},
    {"id": "t15", "title": "Pricing Plans", "url": "acme.example/pricing", "layout": "cards", "variant": "pricing", "category": "pricing", "keywords": ["pricing", "plans"]},
    {"id": "t16", "title": "Account Settings", "url": "acme.example/settings", "layout": "form", "variant": "settings", "category": "settings", "keywords": ["settings", "account"]},
    {"id": "t17", "title": "User Profile", "url": "acme.example/profile", "layout": "form", "variant": "profile", "category": "profile", "keywords": ["profile", "user"]},
    {"id": "t18", "title": "404 Page Not Found", "url": "acme.example/missing", "layout": "error", "variant": "404", "category": "error", "keywords": ["404", "not-found", "error"]},
    {"id": "t19", "title": "Connection Failed", "url": "app.example/offline", "layout": "error", "variant": "network", "category": "error", "keywords": ["connection", "network", "error"]},
    {"id": "t20", "title": "December Calendar", "url": "cal.example/december", "layout": "calendar", "variant": "calendar", "category": "calendar", "keywords": ["calendar", "december"]},
    {"id": "t21", "title": "Sprint Kanban Board", "url": "board.example/sprint", "layout": "kanban", "variant": "kanban", "category": "kanban", "keywords": ["kanban", "sprint", "board"]},
    {"id": "t22", "title": "File Manager", "url": "files.example/home", "layout": "list", "variant": "files", "category": "files", "keywords": ["file", "files", "folder"]},
    {"id": "t23", "title": "Search Results", "url": "search.example/q", "layout": "list", "variant": "search", "category": "search", "keywords": ["search", "results"]},
    {"id": "t24", "title": "Photo Gallery", "url": "photos.example/gallery", "layout": "cards", "variant": "photos", "category": "photos", "keywords": ["photo", "photos", "gallery"]},
    {"id": "t25", "title": "Music Player", "url": "music.example/player", "layout": "cards", "variant": "media", "category": "media", "keywords": ["music", "player", "song"]},
    {"id": "t26", "title": "Weather Forecast", "url": "weather.example/forecast", "layout": "cards", "variant": "weather", "category": "weather", "keywords": ["weather", "forecast"]},
    {"id": "t27", "title": "Support Ticket #331", "url": "help.example/tickets/331", "layout": "list", "variant": "ticket", "category": "support", "keywords": ["ticket", "support"]},
    {"id": "t28", "title": "Quiz Results", "url": "quiz.example/results", "layout": "cards", "variant": "quiz", "category": "quiz", "keywords": ["quiz", "results"]},
    {"id": "t29", "title": "Meeting Transcript", "url": "docs.example/transcript", "layout": "document", "variant": "transcript", "category": "document", "keywords": ["meeting", "transcript"]},
    {"id": "t30", "title": "System Error", "url": "app.example/error", "layout": "error", "variant": "error", "category": "error", "keywords": ["error", "system"]},
]


def _font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    candidates = [
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf" if bold else "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/Library/Fonts/Arial Bold.ttf" if bold else "/Library/Fonts/Arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for path in candidates:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default(size=size)


def _wrap(draw: ImageDraw.ImageDraw, text: str, fnt: ImageFont.FreeTypeFont, width: int) -> list[str]:
    lines: list[str] = []
    current = ""
    for word in text.split():
        probe = f"{current} {word}".strip()
        if draw.textlength(probe, font=fnt) <= width:
            current = probe
        else:
            if current:
                lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines


def _paragraph(draw, text, x, y, width, fnt, fill, line_height=28) -> int:
    for line in _wrap(draw, text, fnt, width):
        draw.text((x, y), line, font=fnt, fill=fill)
        y += line_height
    return y


def _chrome(title: str, url: str, accent: str, dark: bool = False):
    image = Image.new("RGB", (WIDTH, HEIGHT), "#0b1220" if dark else "#f4f6f8")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, WIDTH, 58), fill="#111827")
    draw.rounded_rectangle((16, 14, 400, 44), radius=14, fill="#1f2937")
    draw.text((30, 18), url, font=_font(15), fill="#cbd5e1")
    for index, color in enumerate(("#ef4444", "#f59e0b", "#22c55e")):
        draw.ellipse((WIDTH - 84 + index * 20, 24, WIDTH - 72 + index * 20, 36), fill=color)
    draw.rectangle((0, 58, WIDTH, 62), fill=accent)
    return image, draw


def _heading(draw, title: str, subtitle: str, accent: str, dark: bool = False) -> int:
    draw.text((40, 86), title, font=_font(34, True), fill="#f8fafc" if dark else "#111827")
    draw.text((40, 132), subtitle, font=_font(16), fill="#94a3b8" if dark else "#6b7280")
    draw.rounded_rectangle((40, 166, 90, 171), radius=2, fill=accent)
    return 196


def _card(draw, box, fill="#ffffff", outline="#e5e7eb", radius=14):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=2)


def _bar_chart(draw, x, y, width, height, accent):
    values = [0.28, 0.38, 0.34, 0.5, 0.58, 0.55, 0.7, 0.78, 0.82, 0.92]
    gap = 14
    bar_width = (width - gap * (len(values) - 1)) / len(values)
    for index, value in enumerate(values):
        left = x + index * (bar_width + gap)
        top = y + height - height * value
        draw.rounded_rectangle((left, top, left + bar_width, y + height), radius=6, fill=accent)


def layout_dashboard(draw, spec, accent):
    y = _heading(draw, spec["title"], "Updated 11 Dec 2026 · All regions", accent)
    labels = [("Revenue", "$1.08M"), ("Active users", "18,340"), ("Conversion", "4.9%"), ("Churn", "2.1%")]
    for index, (label, value) in enumerate(labels):
        x = 40 + index * 305
        _card(draw, (x, y, x + 285, y + 120))
        draw.text((x + 22, y + 20), label, font=_font(16), fill="#6b7280")
        draw.text((x + 22, y + 54), value, font=_font(34, True), fill="#111827")
    chart_y = y + 150
    _card(draw, (40, chart_y, 790, 790))
    draw.text((64, chart_y + 20), "Monthly recurring revenue", font=_font(20, True), fill="#111827")
    _bar_chart(draw, 70, chart_y + 70, 690, 190, accent)
    _card(draw, (820, chart_y, 1240, 790))
    draw.text((844, chart_y + 20), "Top accounts", font=_font(20, True), fill="#111827")
    for index, (name, amount) in enumerate([("Northwind", "$182k"), ("Globex", "$154k"), ("Initech", "$121k"), ("Umbrella", "$98k")]):
        row_y = chart_y + 76 + index * 54
        draw.text((844, row_y), name, font=_font(17), fill="#374151")
        draw.text((1120, row_y), amount, font=_font(17, True), fill="#111827")
        draw.line((844, row_y + 36, 1214, row_y + 36), fill="#f3f4f6", width=2)


def layout_code(draw, spec, accent):
    y = _heading(draw, spec["title"], "main branch · saved 2 minutes ago", accent, dark=True)
    draw.rounded_rectangle((40, y, 1240, 790), radius=14, fill="#111827", outline="#1f2937")
    filename = spec["variant"] + ".py" if spec["variant"] == "python" else "review.diff"
    draw.rounded_rectangle((60, y + 18, 340, y + 54), radius=8, fill="#1f2937")
    draw.text((76, y + 25), filename, font=_font(16), fill="#cbd5e1")
    if spec["variant"] == "diff":
        diff_lines = [
            ("+", "def total(items):", "#86efac"),
            ("-", "    return sum(items)", "#fca5a5"),
            ("+", "    return sum(item.price for item in items)", "#86efac"),
            ("+", "def label(item):", "#86efac"),
            ("+", "    return item.name.strip().title()", "#86efac"),
        ]
    else:
        diff_lines = [
            (" ", "import re", "#cbd5e1"),
            (" ", "", "#cbd5e1"),
            (" ", "def sort_items(items):", "#cbd5e1"),
            (" ", "    return sorted(items, key=lambda x: x[0])", "#cbd5e1"),
            (" ", "", "#cbd5e1"),
            (" ", "def clean_name(value):", "#cbd5e1"),
            (" ", '    return re.sub(r"\\s+", "-", value.strip())', "#cbd5e1"),
        ]
    for index, (marker, text, color) in enumerate(diff_lines):
        row_y = y + 80 + index * 38
        draw.text((70, row_y), f"{index + 1:>3}", font=_font(15), fill="#64748b")
        draw.text((120, row_y), marker, font=_font(16, True), fill="#fbbf24" if marker != " " else "#64748b")
        draw.text((145, row_y), text, font=_font(16, True), fill=color)


def layout_document(draw, spec, accent):
    y = _heading(draw, spec["title"], "Acme Docs · 6 min read", accent)
    if spec["variant"] in ("recipe",):
        _card(draw, (40, y, 1240, y + 80))
        draw.text((64, y + 22), "Ingredients: bananas · flour · eggs · milk · butter", font=_font(18), fill="#374151")
    _paragraph(
        draw,
        "This page walks through the topic in plain language, with short sections and concrete examples. "
        "The content is synthetic and was generated for the Screenshot Notes benchmark.",
        44,
        y + 110,
        760,
        _font(18),
        "#374151",
    )
    _paragraph(
        draw,
        "Key points: start with the problem, show the smallest useful example, and finish with a summary "
        "that is easy to scan. The layout uses a narrow reading column with a sidebar.",
        44,
        y + 260,
        760,
        _font(18),
        "#374151",
    )
    _card(draw, (860, y + 100, 1240, y + 430), fill="#eef4ec", outline="#dce5dc")
    draw.text((890, y + 140), "Quick facts", font=_font(22, True), fill="#23322c")
    for index, line in enumerate(["Section 1 — Overview", "Section 2 — Example", "Section 3 — Summary"]):
        draw.text((890, y + 200 + index * 44), line, font=_font(17), fill="#426f50")


def layout_list(draw, spec, accent):
    y = _heading(draw, spec["title"], "Sorted by most recent", accent)
    variant = spec["variant"]
    if variant == "email":
        _card(draw, (40, y, 300, 790))
        for index, label in enumerate(["Inbox", "Starred", "Sent", "Drafts", "Trash"]):
            draw.text((64, y + 24 + index * 44), label, font=_font(17, True if index == 0 else False), fill=accent if index == 0 else "#4b5563")
        _card(draw, (320, y, 1240, 790))
        for index, (sender, subject) in enumerate([("Maya Chen", "Q4 planning notes"), ("Noah Patel", "Review the new dashboard"), ("Priya Shah", "Invoice question"), ("Leo Martin", "Standup follow-up")]):
            row_y = y + 24 + index * 86
            draw.ellipse((344, row_y + 4, 388, row_y + 48), fill="#e6f0e4")
            draw.text((404, row_y), sender, font=_font(18, True), fill="#111827")
            draw.text((404, row_y + 30), subject, font=_font(16), fill="#6b7280")
            draw.line((344, row_y + 66, 1216, row_y + 66), fill="#f3f4f6", width=2)
    elif variant == "invoice":
        _card(draw, (40, y, 1240, 790))
        draw.text((70, y + 26), "Bill to: Acme Analytics", font=_font(18), fill="#374151")
        for index, (label, amount) in enumerate([("Design subscription", "$240.00"), ("Hosting", "$64.00"), ("Support plan", "$120.00"), ("Tax", "$38.00")]):
            row_y = y + 100 + index * 64
            draw.text((70, row_y), label, font=_font(18), fill="#374151")
            draw.text((1060, row_y), amount, font=_font(18, True), fill="#111827")
            draw.line((70, row_y + 40, 1210, row_y + 40), fill="#f3f4f6", width=2)
        draw.text((960, y + 420), "Total: $462.00", font=_font(26, True), fill=accent)
    elif variant == "files":
        _card(draw, (40, y, 1240, 790))
        for index, (name, meta) in enumerate([("Design", "12 items"), ("Reports", "8 items"), ("Photos", "134 items"), ("Backups", "4 items"), ("Contracts", "21 items")]):
            row_y = y + 26 + index * 74
            draw.rounded_rectangle((70, row_y, 108, row_y + 32), radius=6, fill="#f3e8c8", outline="#e5d3a3")
            draw.text((128, row_y - 2), name, font=_font(19, True), fill="#111827")
            draw.text((128, row_y + 26), meta, font=_font(14), fill="#6b7280")
            draw.line((70, row_y + 58, 1210, row_y + 58), fill="#f3f4f6", width=2)
    elif variant == "search":
        draw.rounded_rectangle((40, y, 1240, y + 58), radius=29, fill="#ffffff", outline="#dce5dc", width=2)
        draw.text((72, y + 14), "Search: quarterly revenue report", font=_font(19), fill="#111827")
        for index, (title, snippet) in enumerate([("Q4 revenue report", "Quarterly results and regional breakdown"), ("Revenue dashboard", "Live KPIs and charts"), ("Sales summary", "Weekly sales and pipeline")]):
            row_y = y + 96 + index * 96
            draw.text((60, row_y), title, font=_font(20, True), fill="#1d4ed8")
            draw.text((60, row_y + 30), snippet, font=_font(16), fill="#6b7280")
    else:
        _card(draw, (40, y, 1240, 790))
        draw.text((70, y + 24), "Ticket #331 · Open", font=_font(22, True), fill="#111827")
        for index, line in enumerate(["Customer: Jordan Lee", "Priority: High", "Created: 11 Dec 2026", "Plan: Pro"]):
            draw.text((70, y + 80 + index * 48), line, font=_font(18), fill="#374151")
        _paragraph(draw, "The export button returns an empty file when the date range spans more than 90 days. Please advise.", 70, y + 310, 1050, _font(18), "#374151")


def layout_chat(draw, spec, accent):
    y = _heading(draw, spec["title"], "3 participants · online", accent)
    _card(draw, (40, y, 1240, 790))
    bubbles = [
        ("left", "Hi! I need help changing my plan."),
        ("right", "Sure — which plan are you on today?"),
        ("left", "We are on Starter and need more seats."),
        ("right", "I can move you to Team with 12 seats."),
    ]
    for index, (side, text) in enumerate(bubbles):
        row_y = y + 26 + index * 76
        if side == "left":
            draw.rounded_rectangle((70, row_y, 680, row_y + 52), radius=18, fill="#eef4ec")
            draw.text((92, row_y + 14), text, font=_font(17), fill="#23322c")
        else:
            draw.rounded_rectangle((600, row_y, 1210, row_y + 52), radius=18, fill=accent)
            draw.text((622, row_y + 14), text, font=_font(17), fill="#ffffff")
    draw.rounded_rectangle((70, 744, 1130, 790), radius=20, fill="#ffffff", outline="#dce5dc", width=2)
    draw.text((92, 754), "Type a message…", font=_font(16), fill="#9ca3af")


def layout_form(draw, spec, accent):
    y = _heading(draw, spec["title"], "Secure connection · acme.example", accent)
    box_left = 390
    _card(draw, (box_left, y, 890, 790))
    draw.text((box_left + 36, y + 28), spec["title"], font=_font(24, True), fill="#111827")
    fields = ["Email address", "Password", "Workspace", "Two-factor code"]
    if spec["variant"] == "checkout":
        fields = ["Email address", "Shipping address", "Card number", "Expiry / CVC"]
    if spec["variant"] == "settings":
        fields = ["Display name", "Notification email", "Time zone", "Language"]
    if spec["variant"] == "profile":
        fields = ["Display name", "Role", "Location", "Bio"]
    for index, label in enumerate(fields):
        field_y = y + 90 + index * 84
        draw.text((box_left + 36, field_y), label, font=_font(14), fill="#6b7280")
        draw.rounded_rectangle((box_left + 36, field_y + 22, 854, field_y + 62), radius=8, fill="#f9fafb", outline="#dce5dc", width=2)
    draw.rounded_rectangle((box_left + 36, y + 470, 854, y + 520), radius=10, fill=accent)
    draw.text((box_left + 390, y + 484), "Continue" if spec["variant"] != "settings" else "Save changes", font=_font(17, True), fill="#ffffff")


def layout_cards(draw, spec, accent):
    y = _heading(draw, spec["title"], "30 items · updated today", accent)
    variant = spec["variant"]
    if variant == "pricing":
        plans = [("Starter", "$12"), ("Team", "$29"), ("Business", "$79")]
        for index, (name, price) in enumerate(plans):
            x = 40 + index * 405
            _card(draw, (x, y, x + 385, 790))
            draw.text((x + 28, y + 28), name, font=_font(22, True), fill="#111827")
            draw.text((x + 28, y + 76), price, font=_font(44, True), fill=accent)
            draw.text((x + 28, y + 140), "per month", font=_font(15), fill="#6b7280")
            for feature_index, line in enumerate(["Unlimited screenshots", "Markdown notes", "Shared folders"]):
                draw.text((x + 28, y + 190 + feature_index * 30), line, font=_font(15), fill="#374151")
    elif variant == "photos":
        labels = ["Sunset", "Mountains", "Coffee", "Forest", "City", "Dinner"]
        for index, label in enumerate(labels):
            col, row = index % 3, index // 3
            x = 40 + col * 405
            card_y = y + row * 290
            _card(draw, (x, card_y, x + 385, card_y + 270), fill=["#dbe7f5", "#e7dcc8", "#e0e8dc"][index % 3], outline="#e5e7eb")
            draw.text((x + 20, card_y + 228), label, font=_font(18, True), fill="#374151")
    elif variant == "media":
        _card(draw, (40, y, 560, y + 560))
        draw.rounded_rectangle((80, y + 40, 440, y + 400), radius=18, fill="#dbe7f5")
        draw.ellipse((210, y + 170, 310, y + 270), fill=accent)
        draw.text((80, y + 430), "Midnight Drive", font=_font(28, True), fill="#111827")
        draw.text((80, y + 474), "The Night Owls · 3:42", font=_font(17), fill="#6b7280")
        _card(draw, (600, y, 1240, y + 560))
        draw.text((632, y + 28), "Up next", font=_font(22, True), fill="#111827")
        for index, (song, artist) in enumerate([("Paper Planes", "Kite"), ("Golden Hour", "Maya"), ("Slow Motion", "Atlas")]):
            draw.text((632, y + 90 + index * 64), song, font=_font(18, True), fill="#374151")
            draw.text((632, y + 116 + index * 64), artist, font=_font(14), fill="#6b7280")
    elif variant == "weather":
        _card(draw, (40, y, 640, y + 360), fill="#e6f0e4", outline="#dce5dc")
        draw.text((80, y + 40), "19°C", font=_font(72, True), fill="#23322c")
        draw.text((80, y + 150), "Partly cloudy · Berlin", font=_font(20), fill="#426f50")
        for index, (day, temp) in enumerate([("Mon", "18°"), ("Tue", "21°"), ("Wed", "17°"), ("Thu", "20°")]):
            x = 720 + index * 130
            _card(draw, (x, y, x + 112, y + 150))
            draw.text((x + 18, y + 20), day, font=_font(16, True), fill="#374151")
            draw.text((x + 18, y + 62), temp, font=_font(28, True), fill=accent)
    else:
        for index in range(3):
            x = 40 + index * 405
            _card(draw, (x, y, x + 385, y + 260))
            draw.ellipse((x + 28, y + 28, x + 92, y + 92), fill="#e6f0e4")
            draw.text((x + 28, y + 124), ["Score 87%", "Great job!", "Keep going"][index], font=_font(26, True), fill="#111827")
            draw.text((x + 28, y + 174), f"{index + 1} of 3 questions", font=_font(16), fill="#6b7280")


def layout_error(draw, spec, accent):
    y = _heading(draw, spec["title"], "Something interrupted the request", accent)
    code = "404" if spec["variant"] == "404" else "500" if spec["variant"] == "error" else "—"
    draw.text((470, y + 10), code, font=_font(170, True), fill="#d1d5db")
    draw.text((470, y + 240), spec["title"], font=_font(34, True), fill="#111827")
    _paragraph(draw, "The page could not be loaded. Check the address, the network connection, or try again in a moment.", 470, y + 296, 560, _font(18), "#6b7280")
    draw.rounded_rectangle((470, y + 400, 720, y + 452), radius=12, fill=accent)
    draw.text((534, y + 414), "Try again", font=_font(18, True), fill="#ffffff")


def layout_calendar(draw, spec, accent):
    y = _heading(draw, spec["title"], "Month view · 31 days", accent)
    _card(draw, (40, y, 1240, 790))
    days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    for index, day in enumerate(days):
        draw.text((64 + index * 166, y + 24), day, font=_font(15, True), fill="#6b7280")
    for index in range(31):
        col = index % 7
        row = index // 7
        cell_x = 64 + col * 166
        cell_y = y + 70 + row * 100
        draw.rounded_rectangle((cell_x, cell_y, cell_x + 146, cell_y + 86), radius=8, fill="#ffffff", outline="#eef1f0", width=2)
        draw.text((cell_x + 12, cell_y + 10), str(index + 1), font=_font(15, True), fill="#374151")
        if index in (4, 12, 19, 24):
            draw.rounded_rectangle((cell_x + 12, cell_y + 40, cell_x + 130, cell_y + 66), radius=6, fill="#eef4ec")
            draw.text((cell_x + 20, cell_y + 46), "Design sync", font=_font(12), fill="#426f50")


def layout_kanban(draw, spec, accent):
    y = _heading(draw, spec["title"], "Active sprint · 3 columns", accent)
    columns = [("To do", ["Write release notes", "Audit permissions"]), ("In progress", ["Fix export bug", "Update onboarding"]), ("Done", ["Search filters", "Settings page"])]
    for index, (name, items) in enumerate(columns):
        x = 40 + index * 405
        draw.text((x, y), name, font=_font(18, True), fill="#374151")
        for item_index, item in enumerate(items):
            card_y = y + 40 + item_index * 150
            _card(draw, (x, card_y, x + 385, card_y + 120))
            draw.text((x + 20, card_y + 24), item, font=_font(17, True), fill="#111827")
            draw.text((x + 20, card_y + 60), "Acme · P1", font=_font(14), fill="#6b7280")


LAYOUTS = {
    "dashboard": layout_dashboard,
    "code": layout_code,
    "document": layout_document,
    "list": layout_list,
    "chat": layout_chat,
    "form": layout_form,
    "cards": layout_cards,
    "error": layout_error,
    "calendar": layout_calendar,
    "kanban": layout_kanban,
}


def main() -> None:
    TASKS_DIR.mkdir(parents=True, exist_ok=True)
    random.seed(7)
    manifest = []
    for index, spec in enumerate(TASKS):
        accent = ACCENTS[index % len(ACCENTS)]
        image, draw = _chrome(spec["title"], spec["url"], accent, dark=spec["layout"] == "code")
        LAYOUTS[spec["layout"]](draw, spec, accent)
        filename = f"{spec['id']}_{spec['layout']}.png"
        image.save(TASKS_DIR / filename)
        manifest.append(
            {
                "id": spec["id"],
                "image": filename,
                "title": spec["title"],
                "category": spec["category"],
                "layout": spec["layout"],
                "keywords": spec["keywords"],
            }
        )
        print(f"wrote {filename}")
    (TASKS_DIR / "tasks.json").write_text(json.dumps({"tasks": manifest}, indent=2) + "\n")
    print(f"wrote {len(manifest)} tasks to {TASKS_DIR / 'tasks.json'}")


if __name__ == "__main__":
    main()
