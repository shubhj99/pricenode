"""Rebuild the 0.9.0 retailer files with python-pptx and reportlab."""
from pathlib import Path
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches, Pt
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Paragraph

ROOT = Path(__file__).resolve().parent
INK, GREEN, FAINT, PAPER, LINE, WHITE = ('0F172A', '0F766E', '475569', 'F7F7F5', 'DDE3E2', 'FFFFFF')
W, H = 13.333, 7.5
TITLE = 'PriceNode 0.9.0'
CAPTION = 'Single-store desktop pilot build  /  Retailer evaluation'
SOURCE = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9170466/'
SLIDES = [
    ('Pricing decisions at the shelf', 'A controlled pilot for margin, waste and price agreement.',
     [('Operator', 'Submit eligible price changes with inventory context.'),
      ('Manager', 'Review the corridor and approve the intended price.'),
      ('Executive', 'Review observed sales, audit events and manual price checks.')]),
    ('Measure the economics in one store', 'Fresh-stock losses and label payback depend on the store and the category.',
     [('Fresh waste', 'Measure expired inventory and write-offs against a comparable baseline.'),
      ('Margin recovery', 'Measure realized net sales and retailer-approved cost against control data.'),
      ('Shelf-to-till price safety', 'Reconcile exported intended prices, shelf readings and checkout readings.')]),
    ('Two engines, one price corridor', 'Integer-paise decisions with category-specific limits.',
     [('Perishables', 'Dead stock receives the highest cover penalty. Expiry markdowns and cost floors glide between scheduled points.'),
      ('Yield', 'Hold through normal demand variation. Cooldown and daily limits reduce discretionary repricing.'),
      ('Manager review', 'Review soft margin conflicts and block hard cost, MRP or ceiling violations.')]),
    ('Evidence behind each price', 'Keep the operational rule quote separate from observational demand modeling.',
     [('Count-demand fit', 'Quasi-Poisson accepts zero-sale days with exposure and weekday controls. Sparse price support can block the estimate.'),
      ('Holdout gate', 'Compare the last 14 eligible observations with a weekday-only baseline. Shrink toward a category prior.'),
      ('Two preview objectives', 'Integrate IST seasonality to estimate a sell-through target or bounded modeled contribution.')]),
    ('Five-minute live walkthrough', 'Use the three fixed Demo accounts with synthetic history.',
     [('00:00–01:30  Operator', 'Open Inventory, review the primary and extra lot fields, then evaluate and submit with a note.'),
      ('01:30–03:00  Manager', 'Quick switch, open Price Decisions, inspect one price, then approve with a rationale.'),
      ('03:00–04:15  Operator', 'Quick switch, export the approved price CSV, and log a simulated POS and shelf check in Activity.'),
      ('04:15–05:00  Executive', 'Quick switch, open Analytics or Activity, inspect comparisons and export the summary.')]),
    ('What the build demonstrates', 'A local decision and approval workflow with independently reviewable evidence.',
     [('Observed or synthetic', 'Live Store imports daily POS data. Demo history is synthetic. Rule Studio projection is assumed.'),
      ('Manual execution', 'CSV generation and operator observations are logged. Zkong is preview/mock. Hanshow is prospective.'),
      ('Recovery', 'Manager can export a complete SQLite snapshot and stage a SHA-256-checked restore.')]),
    ('90-day pilot decision', 'Agree the retailer baseline and clear the safety gates before changing live prices.',
     [('Shadow first', 'Validate de-identified POS, lot, stockout and promotion feeds. Agree the eligible category and baseline.'),
      ('Gate before write-back', 'Require at least 99.5% shelf-to-POS match, zero till overcharge above shelf or MRP, and tested rollback.'),
      ('Measure against a control', 'Measure waste and margin deltas against a comparison store with agreed exclusions and confidence intervals.')])
]

def rgb(value):
    return RGBColor.from_string(value)

def text(slide, value, x, y, w, h, size, color=INK, family='Aptos', bold=False):
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    frame = box.text_frame
    frame.word_wrap = True
    frame.margin_left = frame.margin_right = 0
    frame.margin_bottom = frame.margin_top = 0
    p = frame.paragraphs[0]
    p.text = value
    p.font.name, p.font.size, p.font.bold, p.font.color.rgb = family, Pt(size), bold, rgb(color)
    return box

def rule(slide, x, y, width, color):
    shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(width), Pt(0.8))
    shape.fill.solid()
    shape.fill.fore_color.rgb = rgb(color)
    shape.line.fill.background()

def build_deck():
    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(W), Inches(H)
    for i, (title, subtitle, rows) in enumerate(SLIDES):
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        dark = i in (0, 6)
        color = WHITE if dark else INK
        muted = 'CBD5E1' if dark else FAINT
        accent = '9BD9CB' if dark else GREEN
        hairline = '36545C' if dark else LINE
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = rgb('11252C' if dark else PAPER)
        text(slide, TITLE.upper() + '  /  RETAILER DEMO', .72, .50, 11.7, .30, 12, accent, bold=True)
        text(slide, title, .72, 1.02, 11.74, .88, 40 if dark else 36, color, 'Georgia')
        text(slide, subtitle, .75, 2.00, 11.7, .66, 18, muted)
        spacing = .80 if len(rows) == 4 else 1.03
        for j, (label, body) in enumerate(rows):
            y = 2.88 + j * spacing
            rule(slide, .74, y, 11.82, hairline)
            text(slide, label, .76, y+.13, 3.28, .61, 15, accent, bold=True)
            text(slide, body, 4.16, y+.13, 8.29, .65 if len(rows)==4 else .80, 16, color)
        rule(slide, .74, 6.86, 11.82, hairline)
        text(slide, CAPTION, .74, 7.00, 10.6, .24, 9, muted)
        text(slide, str(i+1).zfill(2), 12.11, 7.00, .42, .24, 9, muted)
        notes = slide.notes_slide.notes_text_frame
        notes.text = title + '\n' + subtitle + '\n' + '\n'.join(f'{label}. {body}' for label, body in rows)
        if i == 1:
            notes.text += '\nReference. A 2022 South India tomato supply-chain study found a median 2.6% of starting inventory diverted among the subset of retailers reporting loss at the start of sale. This is a narrow study, not a chain-wide benchmark. ' + SOURCE
        if i == 4:
            notes.text += '\nUse a Demo perishable with saleable stock and future expiry. If demo batches are out of date, update the expiry first. Identify the check as a tabletop demonstration.'
    deck.save(ROOT / 'PriceNode-Retailer-Product-Demo.pptx')

PAGES = [
    ('Store pricing under review', 'A locally installed single-store workflow for retail category, operations and IT leads.',
     [('Controlled roles', 'Operator imports stock, manages lots, submits price proposals and records manual checks. Manager controls approvals, counters, policy, users and recovery. Executive sees analytics, audit and summary downloads. Live requires Manager setup and password sign-in.'),
      ('One price per SKU', 'Multiple expiry lots share one shelf and POS price. Policy uses the earliest saleable expiry and highest saleable unit cost. Expired or restricted lots with stock can hold the entire SKU until reconciled.'),
      ('Approved price handoff', 'An eligible Manager-approved price exports with a handoff ID. Operators record observed POS and shelf readings against that ID. The file is an intended-price handoff and the recorded check is operator evidence.'),
      ('Hardware status', 'Manual POS and shelf execution. Zkong local payload preview and mock adapter tests. Hanshow prospective.')]),
    ('Data, pricing and recovery', 'Start with de-identified retailer exports and agree the revenue convention before comparing periods.',
     [('Inventory and lots', 'SKU, item, category, stock, base price, MRP, unit cost and hourly velocity. For each expiry lot provide lot code, stock units, IST expiry, unit cost and sale status. Pharma uses a retailer-entered ceiling.'),
      ('Daily POS feed', 'date_ist, sku, units_sold, revenue_paise, avg_price_paise, is_promo, is_stockout. Optional closing_stock. Alternate files with selling exposure hours support calibration. Retailer identity and payment records are unnecessary.'),
      ('Pricing and statistical controls', 'Continuous expiry curves, paise guardrails, yield deadband and update controls. The quasi-Poisson preview accepts zero sales, shrinks estimates toward a category prior and gates on chronological holdout performance. IST seasonality feeds sell-through and contribution previews.'),
      ('Verified recovery', 'Manager can download a checksum snapshot and stage a verified SQLite restore with a pre-restore rollback copy. Operational replacement follows the documented closed-app process.')]),
    ('90-day pilot readiness', 'Use a read/export-first shadow pilot. Agree the rollout gates with the retailer before any live workflow.',
     [('Days 1–30   Reconcile the inputs', 'Reconcile units, costs, stock, MRP, date and lot coverage against source files. Review pricing and legal limits with the retailer. Agree worked examples and exception owners.'),
      ('Days 31–60   Shadow and compare', 'Review false alerts, fit failures and proposals alongside current operations. Check complete SKU-day coverage and compare results against the agreed control.'),
      ('Days 61–90   Measure a controlled live test', 'Only after category, operations and IT approval. Require at least 99.5% shelf-to-POS agreement, zero till overcharge above shelf price or MRP, and a successful rollback rehearsal.'),
      ('Evaluate outcomes', 'Measure realized margin and waste delta against a matched control with agreed conventions. Separately report operational exceptions, observed sales, and model forecasts.')])
]

def para(canvas, content, x, y, width, size, leading, color, font='Helvetica'):
    style = ParagraphStyle('body', fontName=font, fontSize=size, leading=leading,
                           textColor=colors.HexColor('#'+color))
    block = Paragraph(content, style)
    _, h = block.wrap(width, 500)
    block.drawOn(canvas, x, y-h)
    return y-h

def build_brief():
    out = Canvas(str(ROOT / 'PriceNode-Capability-and-Pilot-Readiness.pdf'), pagesize=(595.276, 841.89))
    out.setTitle('PriceNode 0.9.0 Capability and Pilot Readiness')
    for index, (title, subheading, rows) in enumerate(PAGES):
        out.setFillColor(colors.HexColor('#'+PAPER))
        out.rect(0, 0, 596, 842, fill=1, stroke=0)
        para(out, TITLE.upper()+'  /  RETAILER BRIEF', 46, 793, 503, 10, 12, GREEN, 'Helvetica-Bold')
        para(out, title, 46, 750, 510, 34, 40, INK, 'Times-Roman')
        para(out, subheading, 46, 685, 503, 14, 21, FAINT)
        y = 602
        for label, body in rows:
            out.setStrokeColor(colors.HexColor('#'+LINE))
            out.line(46, y, 550, y)
            left = para(out, label, 46, y-15, 143, 12, 17, GREEN, 'Helvetica-Bold')
            right = para(out, body, 201, y-15, 349, 12, 17, INK)
            y = min(left, right)-24
        if y < 93:
            raise ValueError('Page body overflow')
        out.line(46, 61, 550, 61)
        para(out, CAPTION, 46, 49, 455, 9, 12, FAINT)
        out.drawRightString(550, 40, str(index+1)+' / 3')
        out.showPage()
    out.save()

if __name__ == '__main__':
    build_deck()
    build_brief()
