# Authentication

## Login implementation

The login entry point is `src/auth_service.py::AuthService.login`.
Its manual requirement mapping is REQ-001.

## Repository lookup

User lookup is defined by `src/user_repository.py::UserRepository.find_by_username`.

## Review notes

The sample uses an illustrative token format. Runtime security and test
execution results require separate verification.
