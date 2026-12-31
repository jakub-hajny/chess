// The rules as the engine implements them (src/engine/game.ts and checkers.ts).
import type { Variant } from '../engine/index.ts'

/** The rules of chess, checkers or (by default) both. */
export function Rules({ only }: { only?: Variant }) {
  return (
    <div className="rules">
      {only !== 'checkers' && <ChessRules />}
      {only !== 'chess' && <CheckersRules />}
      <section>
        <h3>Clock and connection</h3>
        <ul>
          <li>With a clock, each player has their own time, which runs only on their turn. Some time controls add a few seconds after each move. Run out and you’re out, just as if you had resigned.</li>
          <li>You can give an opponent some of your own time, on your turn or theirs: about a tenth of what everyone started with at a go, as long as you keep at least as much yourself. It comes off your clock and goes onto theirs.</li>
          {only !== 'checkers' && <li>In chess, while others move, you can line up your next move (a premove): pick a piece and a square, and it’s played the moment your turn comes, if it’s still allowed. A pawn premoved onto your promotion row becomes a queen. Press Esc or right-click the board to cancel.</li>}
          <li>If a player is disconnected for a minute on their own turn, the others can remove them.</li>
        </ul>
      </section>
    </div>
  )
}

function CheckersRules() {
  return (
    <>
      <section>
        <h3>Checkers</h3>
        <ul>
          <li>Czech rules, on every board. Each player starts with 12 men on the dark squares of their first three rows. In 1v1, white moves first; on the bigger boards, play goes clockwise as in chess.</li>
          <li>A man steps one square diagonally forward. It takes by jumping over an opponent’s piece diagonally forward onto the free square beyond, never backward.</li>
          <li>A man that reaches the squares where a pawn would promote becomes a king, marked with a crown. Your crowning row is tinted for you. A king moves any distance along a diagonal, and takes a piece anywhere along it, landing on any free square beyond.</li>
          <li>Taking is compulsory, and a move goes on taking while it can. If one of your kings can take, a king must take. A taken piece stays on the board until the move ends, so it can’t be jumped twice. A man crowned during a capture stops there.</li>
          <li>To play a capture of several jumps, pick the piece, then each square it lands on: when only one way on is left, the rest is played for you.</li>
          <li>On the cross and six-sided boards, a man moves where a pawn of its color would capture, and kings follow the bishops’ diagonals, which split in two at the middle of the six-sided board.</li>
        </ul>
      </section>
      <section>
        <h3>Who wins at checkers</h3>
        <ul>
          <li>A player with no pieces, or no move on their turn, is out, and their pieces leave the board.</li>
          <li>1v1: take or block all your opponent’s pieces to win. It’s a draw when the same position comes up a third time, or after 30 moves each with only kings moving and nothing taken.</li>
          <li>Free-for-all and 3 players: there are no points. The last one standing wins. If everyone still in agrees to end the game, they share the win.</li>
          <li>2v2: partners can’t take each other’s pieces. Your side loses once you and your partner are both out. All four agreeing is a draw.</li>
          <li>Checkers games are unrated and aren’t kept on profiles. There are no checkers bots yet.</li>
        </ul>
      </section>
    </>
  )
}

function ChessRules() {
  return (
    <>
      <section>
        <h3>Four players</h3>
        <ul>
          <li>Four armies sit around a cross-shaped board. Red moves first, then play goes clockwise: Blue, Yellow, Green.</li>
          <li>Pieces move as in ordinary chess. Pawns march toward the far side and capture diagonally forward. Castling works on both sides. There is no en passant.</li>
          <li>A pawn promotes on reaching the 8th rank from its own side, just past the middle of the board. Your promotion row is tinted in your color.</li>
          <li>Only opponents give check. If a move leaves someone’s king open, the next attacker may capture it.</li>
          <li>On your turn, if you have no legal move you are out: checkmated if you are in check, stalemated if not. Your pieces turn grey and stay as obstacles that anyone can take.</li>
        </ul>
      </section>
      <section>
        <h3>Free-for-all</h3>
        <ul>
          <li>For four players on the cross board, or three on the six-sided board.</li>
          <li>Captures score: pawn 1, knight 3, bishop 3, rook 5, queen 9. A promoted piece is worth 1 and a grey piece 0.</li>
          <li>Checkmating or capturing a king scores 20. If several players give check, the one who moved last gets it.</li>
          <li>The game ends when one player is left, or when everyone still in agrees. With two left, a player 20 points ahead may end it.</li>
          <li>Highest score wins. On a tie, whoever stayed in longest.</li>
          <li>If spawning is on, you can spend points on your turn to place a new queen, rook, bishop or knight on a free square in your first two rows. It counts as your move, and the price, set before the game, comes off your score.</li>
        </ul>
      </section>
      <section>
        <h3>2v2 teams</h3>
        <ul>
          <li>Red and Yellow play Blue and Green. Partners sit opposite, never check each other and can’t take each other’s pieces.</li>
          <li>The first checkmate, captured king, resignation or timeout decides the game. A stalemate, or all four agreeing, is a draw.</li>
        </ul>
      </section>
      <section>
        <h3>1v1</h3>
        <ul>
          <li>Ordinary chess: white moves first, with castling, en passant and promotion as usual.</li>
          <li>Checkmate wins. It’s a draw on stalemate, when the same position comes up a third time, after fifty moves each without a capture or a pawn move, or when neither side has enough pieces left to checkmate.</li>
          <li>Run out of time and you lose, unless your opponent has only their king left: then it’s a draw.</li>
        </ul>
      </section>
      <section>
        <h3>3 players</h3>
        <ul>
          <li>Three armies sit on every other side of a six-sided board, each on its own third: four rows of eight, set out like half an ordinary board. Red moves first, then play goes clockwise: Blue, Yellow.</li>
          <li>Files and diagonals run on through the middle into the other thirds. Where six squares meet at the centre point, a diagonal splits in two, onto both squares of its own shade, and a bishop or queen may take either branch. A king there can step onto those two squares, but not onto the one straight across. Near the middle a knight can have more than eight moves.</li>
          <li>Pawns head for the middle, then on into another player’s third, and promote on reaching that player’s back row, which is tinted for you. There is no en passant.</li>
          <li>Otherwise it plays like free-for-all: points, checkmate and stalemate knock you out, and the highest score wins.</li>
        </ul>
      </section>
      <section>
        <h3>Ten players</h3>
        <ul>
          <li>Ten armies stand in bays along the walls of a long hall: three on each long side, two on each short one. White moves first, from the middle of the bottom, then play goes clockwise. The board is turned so that you’re at the bottom or on the left; on a phone it stands upright. The button in its corner shows it closer.</li>
          <li>Every king starts in a row of its own behind the rest of its army, so there is no castling. Pawns march straight across the hall and promote on their sixth step onto the floor, on the row tinted for you.</li>
          <li>Captures and mates score as in free-for-all, and you can spend points on new pieces if spawning is on. Checkmate, stalemate, resigning or running out of time knocks you out, but your points still count.</li>
          <li>The game ends after 25 rounds, or earlier if only one player is left or everyone still in agrees. The most points win.</li>
          <li>5v5 teams: White, Orange, Teal, Yellow and Pink are the light side, and Purple, Black, Red, Blue and Green the dark one, so you always sit between two opponents. Your side can’t check you or take your pieces. Each side’s points are added together, and a side with no one left loses.</li>
          <li>Thin lines on the board show the moves made since your last turn. Press a player in the list, or one of their pieces, to pick out their whole army.</li>
          <li>Games for ten are unrated.</li>
        </ul>
      </section>
      <section>
        <h3>4D chess</h3>
        <ul>
          <li>White against Black on a board with four directions instead of two: sixteen small 4×4 boards. They’re drawn in 3D as four towers, A to D, each a stack of four boards with board 1 at the bottom; drag them to turn them, and pinch to zoom on a phone. Under the board you can switch to a flat view, with the boards in a 4 by 4 grid.</li>
          <li>A square is named by its board (A1 to D4: tower, then floor) and its place on that board (a1 to d4): B1c1 is square c1 on board B1, the bottom of tower B.</li>
          <li>Besides moving along a file or a rank of its board, a piece can move to the same square on the board above or below it, or in the tower beside it. Pick a piece and that square is outlined on every other board.</li>
          <li>A rook moves straight in any one of the four directions. A bishop moves diagonally across two, three or all four of them at once: one rank up and one board to the right is a diagonal step. A queen moves either way, and a king one step in any direction. A knight moves two steps in one direction and one in another.</li>
          <li>Pawns move one step forward: up a rank, or up a floor. They capture one step forward either way plus one step sideways, a file across or one tower across. There is no double step, en passant or castling.</li>
          <li>White starts on rank 1 of the bottom boards, A1 to D1, with pawns on rank 2 of the boards above, A2 to D2. Black mirrors them on the top boards, A4 to D4, and on A3 to D3. A pawn promotes on the far rank of the far floor: rank 4 of A4 to D4 for White, tinted for you.</li>
          <li>Checkmate wins. It’s a draw on stalemate, the same position a third time, fifty moves each without a capture or a pawn move, or when only the two kings are left. 4D games are unrated.</li>
        </ul>
      </section>
      <section>
        <h3>Bots</h3>
        <ul>
          <li>Any free seat can take a bot, easy, medium or hard. At least one person has to play.</li>
          <li>Bots think in the browser of a player at the board: whoever added them, or another player if they leave. With no one there, the bots wait.</li>
          <li>A bot agrees to a draw in 1v1 or teams when it isn’t ahead. In a points game it agrees to end only when it’s leading, or when only kings are left and no one can afford a piece. Once only bots are left in a points game, the game ends and the highest score wins.</li>
          <li>
            The 1v1 bot is <a href="https://stockfishchess.org/" target="_blank" rel="noreferrer">Stockfish</a>, free software under the GPL
            (<a href="https://github.com/official-stockfish/Stockfish" target="_blank" rel="noreferrer">source</a>,
            {' '}<a href="https://github.com/nmrugg/stockfish.js" target="_blank" rel="noreferrer">browser version</a>), set weaker for easy and medium.
            The bots on the other boards are Crossboard’s own.
          </li>
        </ul>
      </section>
    </>
  )
}
