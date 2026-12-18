"""Exercise direct and fixture-provided repository access."""

import pytest

from src.user_repository import UserRepository, validate_email


@pytest.fixture
def repository():
    return UserRepository()


class TestUserRepository:
    def test_unknown_user_returns_none(self):
        users = UserRepository()
        assert users.find_by_id("missing") is None


@pytest.mark.parametrize(("email", "expected"), [("user@example.com", True), ("invalid", False)])
def test_email_validation(email, expected):
    assert validate_email(email) is expected


def test_fixture_provided_user_lookup(repository):
    assert repository.find_by_id("1") == {"id": "1", "username": "admin"}


def test_fixture_provided_user_creation(repository):
    created = repository.create_user("guest", "example-hash")
    assert created["username"] == "guest"
