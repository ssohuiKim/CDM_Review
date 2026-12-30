# DILI-Assist (CDM-Review)

Medical data visualization and assessment tool for Drug-Induced Liver Injury (DILI) research. It shows each patient's course after immune checkpoint inhibitor (ICI) therapy and supports RUCAM (updated 2016) causality assessment. Everything runs in the browser; no patient data is sent to a server.

## Features

- **Patient Course Figure**: CTCAE grade strip, ICI dosing, ALT/AST, ALP/total bilirubin and co-medication bars colored by LiverTox grade, on a shared zoomable timeline (day 0 = first ICI dose)
- **RUCAM Assessment**: Hepatocellular and cholestatic/mixed versions, auto-filled items with item-level confirmation, "Cannot judge" option, saved only in this browser (IndexedDB)
- **Using AI (optional)**: one button fills items 4 (co-medications), 5 (alternative causes) and 7 (re-exposure) using an Ollama model (lab server or the evaluator's own computer); each AI answer has a "?" icon showing its reason and confidence
- **LiverTox Grading**: Co-medications graded A–E*/X from the NIH LiverTox list (bundled JSON)
- **Literature Search Assistant**: PubMed integration for DILI research (queries are sanitized first)
- **Report Generation**: Export patient reports with charts

## Quick Start

### 1. Frontend Development

```bash
cd frontend
npm install
npm run dev
```

The application will be available at `http://localhost:5173`

### 2. Docker Deployment

```bash
docker compose up --build
```

Access the application at `http://localhost:15465`

## Data Input

- **RUCAM master workbook (`.xlsx`)**: parsed in the browser (JSZip); this is the main input.
- **CDM TSV/CSV upload (legacy)**: processed in the browser with DuckDB-wasm.

Nothing you load or enter is transmitted to a server.

## Local LLM

**Using AI button (in the web tool).** `frontend/src/lib/rucam/llm.js` asks an Ollama model. The AI settings (gear icon) choose where it runs:
- **Lab server (default during temporary hosting):** the browser calls this app's own `/api/ai` route (`frontend/src/routes/api/ai/+server.js`), which forwards to the server's Ollama (`OLLAMA_ENDPOINT`, default `http://ollama:11434` from `compose.yml`; model `gemma3:12b-24k`). The question contains the patient's data, so it passes through the server. The route does not log or store it.
- **This computer:** the browser calls Ollama at `http://localhost:11434` directly; only loopback addresses are accepted, and nothing goes to a server. If the page is not opened from `localhost`, start Ollama with `OLLAMA_ORIGINS` set to the page's address.

For the formal release, set `DEFAULT_BACKEND = 'local'` in `llm.js` and delete `src/routes/api/ai/`. AI only fills items that are not yet answered or confirmed; the evaluator reviews and confirms every item. Item 4 answers that contradict the timing rule (computed in code) are corrected and the correction is written in the reason.

**Offline experiments.** The older Ollama clients and prompts used for evaluation live in `eval/` (`eval/lib/site_ai/`) and run from the command line; see `eval/PROMPTS.md`.

## Project Structure

```
CDM_Review/
├── frontend/               # SvelteKit application
│   ├── src/
│   │   ├── lib/
│   │   │   ├── cohort/            # xlsx parsing, patient timeline, LiverTox, figure
│   │   │   ├── rucam/             # RUCAM criteria, scoring, forms, storage, llm.js (Using AI)
│   │   │   ├── literatureAssistant/  # Literature search assistant
│   │   │   └── *.svelte           # UI components
│   │   └── routes/        # Pages
│   └── static/            # Static assets
├── eval/                  # Offline evaluation scripts (Ollama clients in eval/lib/site_ai)
├── nginx/                 # Nginx configuration
└── docker-compose.yml     # Docker setup
```

## Documentation

- **[CLAUDE.md](CLAUDE.md)**: Detailed project overview and architecture
- **[copilot-instructions.md](copilot-instructions.md)**: Chatbot implementation guidelines

## Technology Stack

- **Frontend**: SvelteKit with adapter-node
- **UI Library**: yesvelte
- **Data Processing**: DuckDB-wasm (in-browser SQL)
- **Spreadsheet input**: JSZip (in-browser xlsx parsing)
- **Deployment**: Docker + nginx
- **Charts**: SVG patient figure (new) and canvas drug chart (legacy upload)

## Development

```bash
# Install dependencies
cd frontend
npm install

# Start development server
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview
```

## Data Requirements

Upload TSV files with the following columns:
- `patient_no`: Patient identifier
- `gender_source_value`: Patient gender
- `age`: Patient age
- `new_drug_exposure_date`: Date of drug exposure
- `day_num`: Day number in treatment timeline
- `drug_concept_id`: OMOP drug concept identifier
- `drug_name`: Drug name
- `drug_name_dose`: Drug name with dosage information
- `ICI_lasting`: ICI drug effect duration indicator
- `measurement_date`: Date of laboratory measurement
- `grade`: Hepatotoxicity severity grade (0-4)
- `diagnosis_group`: Drug hepatotoxicity classification (toxic/safe)

See the About page in the application for detailed data extraction instructions.

## Security & Privacy

- **Client-side Processing**: All patient data processing happens in-browser using DuckDB-wasm
- **Browser only**: xlsx parsing, figures, RUCAM scoring and storage all happen in the browser. The only exception is the optional "Using AI" button set to "Lab server" (temporary hosting), which sends that patient's data to the server's Ollama
- **PHI Sanitization**: Literature-search queries are sanitized before any external API call
- **No Server Storage**: Patient data and assessments are never stored on the server

## License

[Add your license here]

## Contributing

[Add contribution guidelines here]

## Support

For issues and questions:
- Create an issue in the repository
- Check documentation files for detailed guides
- Review console logs (F12) for debugging

---

**Note**: This application is for research purposes. Assessments should be reviewed by qualified medical professionals.
