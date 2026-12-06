-- Lo dibujado a mano en los canvas, trazo a trazo, en vez de dentro del JSON
-- del canvas (los trazos que ya hubiera se pasan aquí al arrancar: ver
-- src/strokes.ts).
CREATE TABLE `canvas_strokes` (
	`note_id` text NOT NULL,
	`id` text NOT NULL,
	`z` real DEFAULT 0 NOT NULL,
	`data` text,
	`rev` integer NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`note_id`, `id`),
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_canvas_strokes_rev` ON `canvas_strokes` (`note_id`,`rev`);
