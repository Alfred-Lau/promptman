"""cli-anything-promptman — agent-native CLI harness for PromptMan.

PEP 420 namespace packaging: cli_anything/ has NO __init__.py on purpose.
"""
from setuptools import find_namespace_packages, setup

setup(
    name="cli-anything-promptman",
    version="1.0.0",
    description="Agent-native CLI harness for PromptMan (local-first AI prompt & Agent Skill workbench)",
    long_description=(
        "cli-anything-promptman drives a real running PromptMan desktop app through its "
        "local HTTP API (127.0.0.1:38472): full prompt/skill CRUD, semantic search, "
        "version history, undo/redo snapshots, JSON output for agents, and an "
        "interactive REPL. Part of the CLI-Anything ecosystem (HKUDS/CLI-Anything)."
    ),
    author="cli-anything",
    license="MIT",
    python_requires=">=3.10",
    packages=find_namespace_packages(include=["cli_anything.*"]),
    package_data={"cli_anything.promptman": ["skills/*.md"]},
    install_requires=["click>=8.0"],
    extras_require={
        # Optional: nicer REPL (history, auto-suggest). HTTP stays on stdlib urllib.
        "repl": ["prompt_toolkit>=3.0"],
    },
    entry_points={
        "console_scripts": [
            "cli-anything-promptman=cli_anything.promptman.promptman_cli:main",
        ],
    },
    classifiers=[
        "Environment :: Console",
        "Intended Audience :: Developers",
        "Programming Language :: Python :: 3",
        "Topic :: Utilities",
    ],
)
