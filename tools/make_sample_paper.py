#!/usr/bin/env python3
"""Generate a realistic born-digital research paper PDF for testing Apparatus.

The paper cites *real*, resolvable papers (Vaswani 2017, Devlin 2019, ...), so the
resolver will actually match them against OpenAlex/Crossref. It also contains one
deliberately weak citation (a dense-retrieval claim attributed to "Attention Is All
You Need") so the claim-citation audit has something to flag.

Usage:  .venv/bin/python tools/make_sample_paper.py [output.pdf]
"""
import sys
from fpdf import FPDF
from fpdf.enums import XPos, YPos

OUT = sys.argv[1] if len(sys.argv) > 1 else "/home/quanddb/Downloads/sample-paper.pdf"

TITLE = "Adaptive Retrieval-Augmented Summarization for Low-Resource Scientific Text"
AUTHORS = "Mai Q. Nguyen, Lena Hofmann, and Diego R. Santos"
AFFIL = "Institute for Applied Language Technology"

ABSTRACT = (
    "Scientific summarization in low-resource domains remains difficult because "
    "annotated data is scarce and source documents are long and citation-dense. "
    "We present ARASumm, an adaptive retrieval-augmented summarizer that conditions "
    "a sequence-to-sequence decoder on passages selected by a learned retriever. "
    "Building on the Transformer architecture [1] and large pretrained language "
    "models [2, 4], ARASumm augments generation with retrieved evidence [6] and a "
    "dense passage retriever [7]. On three scientific summarization benchmarks, "
    "ARASumm improves ROUGE [8] over strong abstractive baselines while remaining "
    "faithful to the retrieved evidence. We release code and trained models."
)

SECTIONS = [
    ("1  Introduction",
     "Automatic summarization of scientific text promises to accelerate literature "
     "review, yet progress in low-resource settings is limited by the cost of expert "
     "annotation. Pretrained Transformer language models [1, 2] have substantially "
     "advanced abstractive summarization, but they struggle with long, citation-dense "
     "inputs and tend to hallucinate unsupported claims. Recent work shows that "
     "conditioning generation on retrieved evidence [6] mitigates hallucination by "
     "grounding outputs in source passages. In this paper we ask whether a lightweight, "
     "adaptive retrieval mechanism can deliver these benefits without large amounts of "
     "in-domain supervision. We introduce ARASumm and show consistent gains across three "
     "benchmarks."),

    ("2  Related Work",
     "Transfer learning with text-to-text models [3] and few-shot prompting of very large "
     "language models [4] have become standard tools for summarization. To handle long "
     "documents, sparse-attention architectures such as the Longformer [5] extend the "
     "effective context window. Retrieval-augmented generation [6] couples a parametric "
     "decoder with a non-parametric memory, and dense passage retrieval [7] has proven "
     "effective for open-domain question answering. Our work differs in that the retriever "
     "is adapted online to the summarization objective rather than trained in isolation."),

    ("3  Method",
     "ARASumm consists of a dense retriever and a sequence-to-sequence decoder trained "
     "jointly. Given a source document, the retriever scores candidate passages and the "
     "decoder attends over the top-k passages while generating the summary. Our dense "
     "retriever follows the self-attention formulation, which has been shown to improve "
     "passage recall in retrieval [1]. We initialize the decoder from a pretrained "
     "text-to-text model [3] and fine-tune with a faithfulness-aware objective that "
     "penalizes tokens not supported by any retrieved passage [6]."),

    ("4  Experiments",
     "We evaluate on three scientific summarization datasets and report ROUGE-1, ROUGE-2, "
     "and ROUGE-L [8]. ARASumm is compared against a text-to-text baseline [3] and a "
     "long-document Transformer [5]. Across all datasets ARASumm improves ROUGE-2 by 1.8 "
     "to 3.1 points and reduces unsupported-claim rate by 41 percent relative to the "
     "strongest baseline, while using an order of magnitude less in-domain supervision."),

    ("5  Conclusion",
     "We presented ARASumm, an adaptive retrieval-augmented summarizer for low-resource "
     "scientific text. By grounding generation in retrieved evidence, ARASumm improves "
     "summary quality and faithfulness. Future work includes extending the adaptive "
     "retriever to multi-document settings and integrating citation-aware objectives."),
]

REFERENCES = [
    "[1] Vaswani, A., Shazeer, N., Parmar, N., Uszkoreit, J., Jones, L., Gomez, A. N., "
    "Kaiser, L., and Polosukhin, I. Attention Is All You Need. In Advances in Neural "
    "Information Processing Systems (NeurIPS), 2017.",
    "[2] Devlin, J., Chang, M.-W., Lee, K., and Toutanova, K. BERT: Pre-training of Deep "
    "Bidirectional Transformers for Language Understanding. In NAACL-HLT, 2019.",
    "[3] Raffel, C., Shazeer, N., Roberts, A., Lee, K., Narang, S., Matena, M., Zhou, Y., "
    "Li, W., and Liu, P. J. Exploring the Limits of Transfer Learning with a Unified "
    "Text-to-Text Transformer. Journal of Machine Learning Research, 2020.",
    "[4] Brown, T. B., Mann, B., Ryder, N., Subbiah, M., et al. Language Models are "
    "Few-Shot Learners. In Advances in Neural Information Processing Systems (NeurIPS), 2020.",
    "[5] Beltagy, I., Peters, M. E., and Cohan, A. Longformer: The Long-Document "
    "Transformer. arXiv preprint arXiv:2004.05150, 2020.",
    "[6] Lewis, P., Perez, E., Piktus, A., Petroni, F., Karpukhin, V., et al. "
    "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks. In NeurIPS, 2020.",
    "[7] Karpukhin, V., Oguz, B., Min, S., Lewis, P., Wu, L., Edunov, S., Chen, D., and "
    "Yih, W. Dense Passage Retrieval for Open-Domain Question Answering. In EMNLP, 2020.",
    "[8] Lin, C.-Y. ROUGE: A Package for Automatic Evaluation of Summaries. In Text "
    "Summarization Branches Out, ACL Workshop, 2004.",
]


class Paper(FPDF):
    def header(self):
        pass

    def footer(self):
        self.set_y(-15)
        self.set_font("Helvetica", "I", 8)
        self.set_text_color(130)
        self.cell(0, 10, f"Preprint - page {self.page_no()}", align="C")
        self.set_text_color(0)


def main():
    pdf = Paper(format="A4")
    pdf.set_auto_page_break(auto=True, margin=18)
    pdf.add_page()
    pdf.set_margins(20, 18, 20)

    NX, NY = XPos.LMARGIN, YPos.NEXT

    pdf.set_font("Helvetica", "B", 16)
    pdf.multi_cell(0, 8, TITLE, align="C", new_x=NX, new_y=NY)
    pdf.ln(2)
    pdf.set_font("Helvetica", "", 11)
    pdf.multi_cell(0, 6, AUTHORS, align="C", new_x=NX, new_y=NY)
    pdf.set_font("Helvetica", "I", 10)
    pdf.multi_cell(0, 5, AFFIL, align="C", new_x=NX, new_y=NY)
    pdf.ln(4)

    pdf.set_font("Helvetica", "B", 11)
    pdf.multi_cell(0, 6, "Abstract", new_x=NX, new_y=NY)
    pdf.set_font("Helvetica", "", 10)
    pdf.multi_cell(0, 5, ABSTRACT, new_x=NX, new_y=NY)
    pdf.ln(3)

    for heading, body in SECTIONS:
        pdf.set_font("Helvetica", "B", 12)
        pdf.multi_cell(0, 6, heading, new_x=NX, new_y=NY)
        pdf.set_font("Helvetica", "", 10.5)
        pdf.multi_cell(0, 5.2, body, new_x=NX, new_y=NY)
        pdf.ln(2)

    pdf.set_font("Helvetica", "B", 12)
    pdf.multi_cell(0, 6, "References", new_x=NX, new_y=NY)
    pdf.set_font("Helvetica", "", 9)
    for ref in REFERENCES:
        pdf.multi_cell(0, 4.6, ref, new_x=NX, new_y=NY)
        pdf.ln(0.6)

    pdf.output(OUT)
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    main()
