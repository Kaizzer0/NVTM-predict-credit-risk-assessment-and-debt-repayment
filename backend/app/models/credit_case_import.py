from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.types import JSONType


class CreditCaseImport(Base):
    __tablename__ = "credit_case_imports"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    rows_json: Mapped[list] = mapped_column(JSONType)
    errors_json: Mapped[list] = mapped_column(JSONType)
    total: Mapped[int]
    valid: Mapped[int]
    processed: Mapped[int] = mapped_column(default=0)
    imported: Mapped[int] = mapped_column(default=0)
    first_case_id: Mapped[int | None]
