import React from 'react';
import { APP_NAME } from '../brand.js';

export default function ScanPrompt() {
  return (
    <div className="status-page center-note">
      <h1>{APP_NAME}</h1>
      <p>Scan the code on your table to see the menu and order.</p>
    </div>
  );
}
