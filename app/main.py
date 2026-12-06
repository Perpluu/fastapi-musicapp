import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Request
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from sqlalchemy.orm import Session

from app.database import engine, Base, SessionLocal, get_db
from app.models import Song, Artist, Playlist, Review
from app.seed import seed_database
from app.auth import router as auth_router
from app.routers.music import router as music_router

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"
TEMPLATES_DIR = BASE_DIR / "templates"
STATIC_DIR.mkdir(parents=True, exist_ok=True)
TEMPLATES_DIR.mkdir(parents=True, exist_ok=True)

# Konfiguracja zapisywania logów do pliku app.log (Kryterium: Inne - zapisywanie logów do pliku)
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    handlers=[
        logging.FileHandler("app.log", encoding="utf-8"),
        logging.StreamHandler(),
    ],
)
logger = logging.getLogger("music_app")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Inicjalizacja bazy danych i danych początkowych przy starcie serwera."""
    logger.info("Uruchamianie serwera i inicjalizacja bazy danych SQL...")
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        seed_database(db)
        logger.info("Baza danych gotowa (dane początkowe załadowane).")
    finally:
        db.close()
    yield
    logger.info("Zamykanie serwera aplikacji.")


app = FastAPI(
    title="PulseWave - Music Streaming & Multi-Protocol App",
    description="Projekt wykorzystujący HTTP REST, Cookies, WebSocket, SSE oraz MQTT",
    version="0.4.0",
    lifespan=lifespan,
)

# Pliki statyczne i szablony Jinja2 (Etap 4)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))


@app.middleware("http")
async def log_http_requests(request: Request, call_next):
    """Middleware logujący każde zapytanie HTTP do pliku app.log."""
    start_time = time.time()
    response = await call_next(request)
    duration_ms = (time.time() - start_time) * 1000
    logger.info(
        f"HTTP {request.method} {request.url.path} - Status: {response.status_code} ({duration_ms:.2f}ms)"
    )
    return response


# Podpięte routery (Etap 2 i Etap 3)
app.include_router(auth_router)
app.include_router(music_router)


@app.get("/", response_class=HTMLResponse, tags=["Frontend UI"])
def render_home(request: Request):
    """Główny widok aplikacji PulseWave (Etap 4 - UI, YouTube Player, Tryb Offline, Panel Admina)."""
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={
            "request": request,
            "app_title": "PulseWave",
            "app_version": app.version,
        },
    )


@app.get("/api/health")
def health_check(db: Session = Depends(get_db)):
    """Endpoint diagnostyczny sprawdzający stan bazy danych."""
    return {
        "status": "ok",
        "stage": "Etap 4 - Frontend UI, Odtwarzacz YouTube, Tryb Offline i Panel Admina",
        "counts": {
            "artists": db.query(Artist).count(),
            "songs": db.query(Song).count(),
            "playlists": db.query(Playlist).count(),
            "reviews": db.query(Review).count(),
        },
    }
