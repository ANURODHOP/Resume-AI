import sys
import docx
from docx.text.paragraph import Paragraph

doc = docx.Document('c:/IMP/B-project/Resume/resume-test.docx')
paragraphs = [Paragraph(p, doc._body) for p in doc.element.xpath('//w:p')]
text = '\n'.join(p.text for p in paragraphs if p.text.strip())
with open('c:/IMP/B-project/Resume/resume-test.txt', 'w', encoding='utf-8') as f:
    f.write(text)
