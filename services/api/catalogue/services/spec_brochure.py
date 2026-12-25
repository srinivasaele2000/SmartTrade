"""Find product cards with explicit technical facts and no price evidence."""

from dataclasses import dataclass
import re

from .catalogue_layout import CARD_CODE, CARD_PRICE, DIMENSION, HSN, NOISE, SKU, code_value, header_columns, line_text, lines_of


PRICE_MARKER = re.compile(
    r'₹|\b(?:M\s*\.?\s*R\s*\.?\s*P\.?|(?:list|unit|sale)\s+price|price\s+per\s+unit|'
    r'prices?|INR|Rs\.?\s*\d)\b', re.I,
)
NON_PRODUCT = re.compile(
    r'^(?:about (?:us|the company)|company profile|corporate profile|our journey|'
    r'(?:our )?branches|(?:branch|regional|sales) offices?|office locations|address list|'
    r'dealer directory|contact us)\b', re.I,
)
SECTION_LABEL = re.compile(r'^(?:section|series|category)\s*[:–-]\s*(.+)$', re.I)
MODEL_LABEL = re.compile(r'\bmodel\s*[:.#-]\s*(?P<sku>[A-Za-z0-9][A-Za-z0-9./_-]*)\s*$', re.I)
FACT = re.compile(
    r'\b(?P<label>power\s+input|air\s+delivery|number\s+of\s+blades|blade\s+(?:size|material)|'
    r'sweep(?:\s+size)?|speed|blades?|height|colou?rs?|wattage|voltage|frequency|capacity)'
    r'(?:\s*[:=–-]\s*|\s+(?=\d)|(?=\s*$))', re.I,
)
FACT_LABELS = {'color': 'Colors', 'colors': 'Colors', 'colour': 'Colors', 'colours': 'Colors', 'sweep size': 'Sweep'}


@dataclass(frozen=True)
class SpecCard:
    name: str
    code: str
    section: str
    facts: dict[str, str]
    bounds: tuple[float, float, float, float]


def _model(text):
    labelled = CARD_CODE.search(text) or MODEL_LABEL.search(text)
    code = code_value(labelled['sku'] if labelled else text)
    if SKU.fullmatch(code) and not DIMENSION.fullmatch(code) and (
        labelled or (len(code) >= 4 and code[0].isalpha())
    ):
        return code, text[:labelled.start()].strip(' |:–-') if labelled else ''
    return None


def _section(text):
    if match := SECTION_LABEL.fullmatch(text):
        return match[1]
    if text.isupper() and re.fullmatch(r'(?:[A-Z][A-Z -]{0,55} )?FANS', text):
        return text
    return ''


def _facts(lines):
    facts = {}
    for index, text in enumerate(lines):
        labels = list(FACT.finditer(text))
        for label_index, match in enumerate(labels):
            end = labels[label_index + 1].start() if label_index + 1 < len(labels) else len(text)
            value = text[match.end():end].strip(' |;')
            if not value and index + 1 < len(lines):
                following = lines[index + 1]
                if re.match(r'^\d', following) and not FACT.search(following):
                    value = following
            if value:
                label = ' '.join(match['label'].lower().split())
                facts.setdefault(FACT_LABELS.get(label, label.capitalize()), value[:160])
    return facts


def has_price_evidence(lines):
    for line in lines:
        text = line_text(line)
        if PRICE_MARKER.search(text) or CARD_PRICE.search(text) or any(
            column.key == 'price' for column in header_columns(line)
        ):
            return True
    return False


def spec_cards(boxes, width, height):
    lines = lines_of(boxes)
    text_lines = [line_text(line) for line in lines]
    if (not lines or any(NON_PRODUCT.match(text) for text in text_lines[:6])
            or has_price_evidence(lines)
            or not any(FACT.search(text) for text in text_lines)):
        return []

    anchors = []
    for line in lines:
        parts = [[]]
        for box in line:
            if parts[-1] and box.x0 - parts[-1][-1].x1 > max(24, 2 * (box.bottom - box.top)):
                parts.append([])
            parts[-1].append(box)
        for part in parts:
            if model := _model(line_text(part)):
                anchors.append((part[0].x0, part[0].center, *model))

    columns = []
    for anchor in sorted(anchors):
        if not columns or anchor[0] - columns[-1][0][0] > width * .15:
            columns.append([])
        columns[-1].append(anchor)
    if not 1 <= len(columns) <= 4:
        return []
    boundaries = [0, *(max(0, col[0][0] - min(width * .06, 32)) for col in columns[1:]), width]
    sections = [(line[0].center, _section(text)) for line, text in zip(lines, text_lines)]
    cards = []
    for column, left, right in zip(columns, boundaries, boundaries[1:]):
        band = []
        for line in lines:
            part = [box for box in line if left <= (box.x0 + box.x1) / 2 < right]
            if part:
                band.append((part[0].center, line_text(part)))
        ordered = sorted(column, key=lambda anchor: anchor[1])
        for index, (_, y, code, prefix) in enumerate(ordered):
            above = (ordered[index - 1][1] + y) / 2 if index else 0
            below = (y + ordered[index + 1][1]) / 2 if index + 1 < len(ordered) else height
            nearby = [(position, text) for position, text in band
                      if max(above, y - 160) <= position < min(below, y + 190)]
            facts = _facts([text for _, text in nearby])
            if len(facts) < 2 or not any(re.search(r'\d', value) for value in facts.values()):
                continue
            titles = [(abs(position - y), text) for position, text in nearby if position != y
                      and len(re.findall(r'[A-Za-z]+', text)) >= 2 and len(text) <= 160
                      and not (NOISE.match(text) or NON_PRODUCT.match(text) or HSN.search(text)
                               or FACT.search(text) or _section(text) or _model(text) or re.match(r'^\d+\s*RPM\b', text, re.I))]
            name = prefix or (min(titles)[1] if titles else '')
            if not name:
                continue
            section = next((value for position, value in reversed(sections) if position < y and value), '')
            cards.append(SpecCard(name, code, section, facts, (left, max(above, y - 250), right, below)))
    return cards
