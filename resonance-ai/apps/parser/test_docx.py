import sys
import docx

doc = docx.Document('c:/IMP/B-project/Resume/resume-test.docx')
print('Old output length:', len('\n'.join(p.text for p in doc.paragraphs)))

paragraphs_text = []
for p in doc.element.xpath('//w:p'):
    texts = p.xpath('.//w:t')
    p_text = ''.join([t.text for t in texts if t.text])
    if p_text.strip():
        paragraphs_text.append(p_text)
print('New output length:', len('\n'.join(paragraphs_text)))
print('New output preview:', '\n'.join(paragraphs_text)[:200])
