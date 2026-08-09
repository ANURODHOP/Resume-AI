"""Inspect the structure of the test resume PDF using PyMuPDF."""
import fitz
import json

doc = fitz.open('c:/IMP/B-project/Resume/resume-test.pdf')
print(f"Pages: {len(doc)}")
print(f"Page size: {doc[0].rect.width:.0f} x {doc[0].rect.height:.0f}")

page = doc[0]
blocks = page.get_text('dict')['blocks']
text_blocks = [b for b in blocks if b['type'] == 0]
img_blocks = [b for b in blocks if b['type'] == 1]
print(f"Text blocks: {len(text_blocks)}, Image blocks: {len(img_blocks)}")

print("\n--- All text spans ---")
for i, b in enumerate(text_blocks):
    for line in b.get('lines', []):
        for span in line.get('spans', []):
            txt = span['text'].strip()
            if txt:
                print(f"  Block={i} Font={span['font']} Size={span['size']:.1f} "
                      f"Color=#{span['color']:06x} "
                      f"Rect=({span['origin'][0]:.0f},{span['origin'][1]:.0f}) "
                      f"Text={repr(txt[:100])}")

# Also test pdf2docx conversion quality
print("\n\n--- Testing pdf2docx conversion ---")
from pdf2docx import Converter
cv = Converter('c:/IMP/B-project/Resume/resume-test.pdf')
cv.convert('c:/IMP/B-project/Resume/resume-test-converted.docx')
cv.close()
print("pdf2docx conversion complete!")

# Inspect the resulting DOCX XML
import zipfile
with zipfile.ZipFile('c:/IMP/B-project/Resume/resume-test-converted.docx', 'r') as z:
    doc_xml = z.read('word/document.xml').decode('utf-8')
    # Count paragraphs and text runs
    import re
    paragraphs = re.findall(r'<w:p[ >]', doc_xml)
    runs = re.findall(r'<w:t[ >]', doc_xml)
    print(f"DOCX paragraphs: {len(paragraphs)}, text runs: {len(runs)}")
    # Show first 2000 chars of document.xml
    print("\nDOCX XML (first 3000 chars):")
    print(doc_xml[:3000])

doc.close()
