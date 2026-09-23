"""Recognize only an explicitly requested separate jacket-and-trousers composition."""

import re

SKI_TWO_PIECE_FORM = "ski jacket and trousers set"


def explicit_ski_two_piece(text: str) -> bool:
    source = text.casefold()
    if not re.search(r"滑雪|雪服|\bski(?:ing)?\b", source):
        return False
    for clause in re.split(r"[。.!?！？;；\n]", source):
        # Ambiguous/negative composition claims never create an additional component.
        if re.search(
            r"不要|不含|不需要|不用|不包括|无需|只有|仅需|\b(?:no|without|only)\b", clause
        ):
            continue
        if re.search(
            r"(?:夹克|外套|\bjacket\b)\s*(?:与|和|及|加|、|\band\b)"
            r"[^,，。;；]{0,16}(?:长裤|裤子|\btrousers\b|\bpants\b)",
            clause,
        ):
            return True
    return False
