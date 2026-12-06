import json
import logging
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User, Artist, Song, Playlist, Review
from app.schemas import (
    ArtistCreate, ArtistUpdate, ArtistResponse,
    SongCreate, SongUpdate, SongResponse,
    PlaylistCreate, PlaylistUpdate, PlaylistResponse,
    ReviewCreate, ReviewUpdate, ReviewResponse
)
from app.auth import get_optional_user, require_user, require_admin

logger = logging.getLogger("music_app")
router = APIRouter(prefix="/api", tags=["CRUD, Wyszukiwanie i Ciasteczka"])


# ==========================================
# 1. ZASÓB: ARTYŚCI (CRUD #1)
# ==========================================
@router.post("/artists", response_model=ArtistResponse, status_code=status.HTTP_201_CREATED)
def create_artist(payload: ArtistCreate, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """CREATE: Dodanie nowego artysty (wymaga roli admin)."""
    existing = db.query(Artist).filter(Artist.name == payload.name).first()
    if existing:
        raise HTTPException(status_code=400, detail="Artysta o takiej nazwie już istnieje.")
    
    artist = Artist(**payload.dict())
    db.add(artist)
    db.commit()
    db.refresh(artist)
    logger.info(f"Admin {admin.username} dodał artystę: {artist.name}")
    return artist


@router.get("/artists", response_model=List[ArtistResponse])
def get_artists(db: Session = Depends(get_db)):
    """READ: Pobranie listy wszystkich artystów."""
    return db.query(Artist).all()


@router.put("/artists/{artist_id}", response_model=ArtistResponse)
def update_artist(artist_id: int, payload: ArtistUpdate, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """UPDATE: Edycja danych artysty (wymaga roli admin)."""
    artist = db.query(Artist).filter(Artist.id == artist_id).first()
    if not artist:
        raise HTTPException(status_code=404, detail="Artysta nie został znaleziony.")
    
    for key, value in payload.dict(exclude_unset=True).items():
        setattr(artist, key, value)
    db.commit()
    db.refresh(artist)
    return artist


@router.delete("/artists/{artist_id}", status_code=status.HTTP_200_OK)
def delete_artist(artist_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """DELETE: Usunięcie artysty i jego utworów (wymaga roli admin)."""
    artist = db.query(Artist).filter(Artist.id == artist_id).first()
    if not artist:
        raise HTTPException(status_code=404, detail="Artysta nie został znaleziony.")
    
    db.delete(artist)
    db.commit()
    return {"message": f"Usunięto artystę o ID {artist_id}"}


# ==========================================
# 2. ZASÓB: PIOSENKI (CRUD #2) + COOKIES `music_taste`
# ==========================================
@router.post("/songs", response_model=SongResponse, status_code=status.HTTP_201_CREATED)
def create_song(payload: SongCreate, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """CREATE: Dodanie nowej piosenki do bazy (wymaga roli admin)."""
    artist = db.query(Artist).filter(Artist.id == payload.artist_id).first()
    if not artist:
        raise HTTPException(status_code=404, detail="Podany artysta nie istnieje.")
    
    song = Song(**payload.dict())
    db.add(song)
    db.commit()
    db.refresh(song)
    logger.info(f"Admin {admin.username} dodał piosenkę: {song.title} ({song.genre})")
    return song


def _parse_music_taste(request: Request) -> dict[str, int]:
    """Bezpiecznie odczytuje słownik wag gatunków z ciasteczka music_taste."""
    taste_cookie = request.cookies.get("music_taste")
    if not taste_cookie:
        return {}
    try:
        parsed = json.loads(taste_cookie)
        if isinstance(parsed, dict):
            return {str(k): int(v) for k, v in parsed.items()}
    except Exception:
        pass
    return {}


@router.get("/taste")
def get_music_taste(request: Request):
    """Zwraca aktualne preferencje gatunkowe zapisane w ciasteczku music_taste."""
    return {"music_taste": _parse_music_taste(request)}


@router.delete("/taste")
def reset_music_taste(response: Response):
    """Czyści ciasteczko music_taste i resetuje rekomendacje gatunkowe."""
    response.delete_cookie("music_taste")
    return {"message": "Zresetowano preferencje gatunkowe (ciasteczko music_taste usunięte).", "music_taste": {}}


@router.get("/songs", response_model=List[SongResponse])
def get_songs(request: Request, db: Session = Depends(get_db)):
    """
    READ: Pobranie listy piosenek (pionowych 'barów').
    Uwzględnia ciasteczko `music_taste` – piosenki z gatunków, których użytkownik
    najczęściej słucha, otrzymują wyższy priorytet i trafiają na samą górę listy!
    """
    songs = db.query(Song).all()
    taste_scores = _parse_music_taste(request)

    scored_songs = [(taste_scores.get(song.genre, 0), song) for song in songs]
    # Sortujemy malejąco wg wyniku z ciasteczka (najwyższe trafienia na górze), a potem wg liczby odtworzeń
    scored_songs.sort(key=lambda x: (x[0], x[1].plays_count), reverse=True)

    sorted_result = []
    for score, song in scored_songs:
        s_res = SongResponse.from_orm(song)
        s_res.recommended_score = score
        sorted_result.append(s_res)

    return sorted_result


@router.get("/songs/search", response_model=List[SongResponse])
def search_songs(request: Request, q: str = Query(..., min_length=1), db: Session = Depends(get_db)):
    """
    Wyszukiwanie danych wg wzorca (HTTP - 0.3 pkt).
    Wyszukuje podciąg w tytule piosenki, gatunku, albumie lub nazwisku artysty (case-insensitive).
    Np. zapytanie ?q=es znajdzie 'Espresso', 'Deszcz', 'Avenoir'.
    """
    search_pattern = f"%{q}%"
    songs = db.query(Song).join(Artist).filter(
        (Song.title.ilike(search_pattern)) |
        (Song.genre.ilike(search_pattern)) |
        (Song.album.ilike(search_pattern)) |
        (Artist.name.ilike(search_pattern))
    ).all()

    taste_scores = _parse_music_taste(request)
    scored_songs = [(taste_scores.get(song.genre, 0), song) for song in songs]
    scored_songs.sort(key=lambda x: (x[0], x[1].plays_count), reverse=True)

    result = []
    for score, song in scored_songs:
        s_res = SongResponse.from_orm(song)
        s_res.recommended_score = score
        result.append(s_res)
    return result


@router.post("/songs/{song_id}/play")
def play_song(song_id: int, request: Request, response: Response, db: Session = Depends(get_db)):
    """
    Akcja odtworzenia piosenki: zwiększa licznik plays_count oraz
    MODYFIKUJE CIASTECZKO `music_taste` użytkownika, zwiększając wagę gatunku odtwarzanego utworu!
    """
    song = db.query(Song).filter(Song.id == song_id).first()
    if not song:
        raise HTTPException(status_code=404, detail="Utwór nie został znaleziony.")

    song.plays_count += 1
    db.commit()

    taste_scores = _parse_music_taste(request)

    # Zwiększamy wagę gatunku o 1
    current_genre = song.genre
    taste_scores[current_genre] = taste_scores.get(current_genre, 0) + 1

    # Zapisujemy zaktualizowane ciasteczko (ważne przez 30 dni)
    response.set_cookie(
        key="music_taste",
        value=json.dumps(taste_scores),
        max_age=30 * 24 * 60 * 60,
        samesite="lax"
    )

    return {
        "message": f"Odtworzono utwór '{song.title}'",
        "genre": current_genre,
        "plays_count": song.plays_count,
        "updated_music_taste": taste_scores
    }


@router.put("/songs/{song_id}", response_model=SongResponse)
def update_song(song_id: int, payload: SongUpdate, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """UPDATE: Edycja piosenki (wymaga roli admin)."""
    song = db.query(Song).filter(Song.id == song_id).first()
    if not song:
        raise HTTPException(status_code=404, detail="Utwór nie został znaleziony.")

    updates = payload.dict(exclude_unset=True)
    if "artist_id" in updates and updates["artist_id"] is not None:
        artist = db.query(Artist).filter(Artist.id == updates["artist_id"]).first()
        if not artist:
            raise HTTPException(status_code=404, detail="Podany artysta nie istnieje.")

    for key, value in updates.items():
        setattr(song, key, value)
    db.commit()
    db.refresh(song)
    return song


@router.delete("/songs/{song_id}", status_code=status.HTTP_200_OK)
def delete_song(song_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """DELETE: Usunięcie piosenki (wymaga roli admin)."""
    song = db.query(Song).filter(Song.id == song_id).first()
    if not song:
        raise HTTPException(status_code=404, detail="Utwór nie został znaleziony.")
    
    db.delete(song)
    db.commit()
    return {"message": f"Usunięto utwór o ID {song_id}"}


# ==========================================
# 3. ZASÓB: PLAYLISTY (CRUD #3)
# ==========================================
@router.post("/playlists", response_model=PlaylistResponse, status_code=status.HTTP_201_CREATED)
def create_playlist(payload: PlaylistCreate, current_user: User = Depends(require_user), db: Session = Depends(get_db)):
    """CREATE: Stworzenie nowej playlisty przez zalogowanego użytkownika."""
    songs = []
    if payload.song_ids:
        songs = db.query(Song).filter(Song.id.in_(payload.song_ids)).all()

    playlist = Playlist(
        name=payload.name,
        description=payload.description,
        owner_id=current_user.id,
        songs=songs
    )
    db.add(playlist)
    db.commit()
    db.refresh(playlist)
    return playlist


@router.get("/playlists", response_model=List[PlaylistResponse])
def get_playlists(current_user: User = Depends(require_user), db: Session = Depends(get_db)):
    """READ: Pobranie playlist zalogowanego użytkownika."""
    return db.query(Playlist).filter(Playlist.owner_id == current_user.id).all()


@router.put("/playlists/{playlist_id}", response_model=PlaylistResponse)
def update_playlist(playlist_id: int, payload: PlaylistUpdate, current_user: User = Depends(require_user), db: Session = Depends(get_db)):
    """UPDATE: Edycja playlisty lub dodanie/usunięcie utworów z niej."""
    playlist = db.query(Playlist).filter(Playlist.id == playlist_id, Playlist.owner_id == current_user.id).first()
    if not playlist:
        raise HTTPException(status_code=404, detail="Playlista nie została znaleziona lub nie masz do niej uprawnień.")
    
    if payload.name is not None:
        playlist.name = payload.name
    if payload.description is not None:
        playlist.description = payload.description
    if payload.song_ids is not None:
        songs = db.query(Song).filter(Song.id.in_(payload.song_ids)).all()
        playlist.songs = songs

    db.commit()
    db.refresh(playlist)
    return playlist


@router.delete("/playlists/{playlist_id}", status_code=status.HTTP_200_OK)
def delete_playlist(playlist_id: int, current_user: User = Depends(require_user), db: Session = Depends(get_db)):
    """DELETE: Usunięcie własnej playlisty."""
    playlist = db.query(Playlist).filter(Playlist.id == playlist_id, Playlist.owner_id == current_user.id).first()
    if not playlist:
        raise HTTPException(status_code=404, detail="Playlista nie została znaleziona.")
    
    db.delete(playlist)
    db.commit()
    return {"message": f"Usunięto playlistę o ID {playlist_id}"}


# ==========================================
# 4. ZASÓB: RECENZJE / KOMENTARZE (CRUD #4)
# ==========================================
@router.post("/reviews", response_model=ReviewResponse, status_code=status.HTTP_201_CREATED)
def create_review(payload: ReviewCreate, current_user: User = Depends(require_user), db: Session = Depends(get_db)):
    """CREATE: Dodanie recenzji / komentarza do piosenki."""
    song = db.query(Song).filter(Song.id == payload.song_id).first()
    if not song:
        raise HTTPException(status_code=404, detail="Utwór nie istnieje.")
    
    review = Review(
        rating=payload.rating,
        comment=payload.comment,
        user_id=current_user.id,
        song_id=payload.song_id
    )
    db.add(review)
    db.commit()
    db.refresh(review)
    
    resp = ReviewResponse.from_orm(review)
    resp.username = current_user.username
    return resp


@router.get("/reviews/song/{song_id}", response_model=List[ReviewResponse])
def get_song_reviews(song_id: int, db: Session = Depends(get_db)):
    """READ: Pobranie wszystkich recenzji dla konkretnego utworu."""
    reviews = db.query(Review).filter(Review.song_id == song_id).all()
    result = []
    for rev in reviews:
        r_resp = ReviewResponse.from_orm(rev)
        r_resp.username = rev.author.username if rev.author else "Nieznany"
        result.append(r_resp)
    return result


@router.put("/reviews/{review_id}", response_model=ReviewResponse)
def update_review(review_id: int, payload: ReviewUpdate, current_user: User = Depends(require_user), db: Session = Depends(get_db)):
    """UPDATE: Edycja własnej recenzji."""
    review = db.query(Review).filter(Review.id == review_id, Review.user_id == current_user.id).first()
    if not review:
        raise HTTPException(status_code=404, detail="Recenzja nie znaleziona lub brak uprawnień.")
    
    if payload.rating is not None:
        review.rating = payload.rating
    if payload.comment is not None:
        review.comment = payload.comment
        
    db.commit()
    db.refresh(review)
    
    resp = ReviewResponse.from_orm(review)
    resp.username = current_user.username
    return resp


@router.delete("/reviews/{review_id}", status_code=status.HTTP_200_OK)
def delete_review(review_id: int, current_user: User = Depends(require_user), db: Session = Depends(get_db)):
    """DELETE: Usunięcie recenzji (właściciel lub admin)."""
    review = db.query(Review).filter(Review.id == review_id).first()
    if not review:
        raise HTTPException(status_code=404, detail="Recenzja nie znaleziona.")
    
    if review.user_id != current_user.id and current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Brak uprawnień do usunięcia tej recenzji.")
    
    db.delete(review)
    db.commit()
    return {"message": f"Usunięto recenzję o ID {review_id}"}