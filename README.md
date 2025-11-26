<<<<<<< HEAD

# Intelligent Timetable Management System (SMVITM)

This project is a full-stack application designed to manage teacher absences at Shri Madhwa Vadiraja Institute of Technology and Management by automating the process of finding and assigning substitute teachers. It features a React/TypeScript frontend and a Node.js/Express backend.

## Project Overview

The application provides role-based access for Admins, Teachers, and Students, a real-time absence management dashboard, and a live timetable that reflects all changes instantly.

### Architecture
-   **Frontend**: React, TypeScript, Vite, Tailwind CSS.
-   **Backend**: Node.js, Express (with an in-memory database populated with real SMVITM data).
-   **AI Integration**: Google Gemini API for intelligent substitute teacher suggestions.

## Prerequisites

-   [Node.js](https://nodejs.org/) (v18.x or later recommended)
-   [npm](https://www.npmjs.com/) (comes with Node.js)

## Local Setup and Installation

1.  **Clone the repository or extract the files** into a project folder.

2.  **Create an Environment File**:
    Create a new file named `.env` in the root of your project folder. This file will hold your Gemini API Key.
    
    Add your API key to this file:
    ```
    API_KEY=YOUR_API_KEY_HERE
    # QuadGroup — Intelligent Timetable Management (modified)

    This repository contains a modified version of the "Intelligent Timetable Management System" web app. It provides a React + TypeScript frontend and a small Node.js backend used for development and demo purposes.

    Repository: https://github.com/Ravikumarhugar2027/QuadGroup

    ## Features
    - Role-based sample UI (Admin / Teacher / Student)
    - Absence dashboard and timetable view
    - Local demo data and simple backend server

    ## Requirements
    - Node.js (v18+ recommended)
    - npm (comes with Node.js)

    ## Local setup
    1. Open a terminal in the project root.
    2. Install dependencies:

    ```powershell
    npm install
    ```

    3. Start the backend server (separate terminal):

    ```powershell
    node server.js
    ```

    4. Start the frontend dev server:

    ```powershell
    npm run dev
    ```

    Frontend is usually served at `http://localhost:5173` and the backend at `http://localhost:3001`.

    ## Environment
    - Create a `.env` file in the project root to add any required API keys (e.g. Gemini API). Example:

    ```
    API_KEY=YOUR_API_KEY
    ```

    ## Notes
    - This README was updated and the project was uploaded to GitHub under the `QuadGroup` repository.

    If you want, I can add a short project description, license, or CI workflow next.
