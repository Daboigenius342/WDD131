// set up the game board or screen,  initialize characters


const character = {
    image: new Image(),
    x: 10,
    y: 450,
    velocityY: 0,
}

let gravity = 2;


let canvas = document.querySelector("canvas");
canvas.width =  800;
canvas.height = 500;

let context = canvas.getContext("2d");
character.image.src = "slime.png";
character.image.onload = function() {
    context.drawImage(character.image, character.x, character.y, 50, 50);
};
// put the image on the canvas and tell it where to be placed
canvas.drawImage(character.image, character.x, character.y, 50, 50);

//2 create a game loop

setInterval(update, 30 );

function update() {

    context.clearRect(0, 0, 800, 500);
    character.velocityY += gravity;
    character.y += character.velocityY;
    //redraw the character to a new position.
    context.drawImage(character.image, character.x, character.y, 50, 50);
}
//3 helper functions for
    // detecting button presses
    document.addEventListener("keydown", (e) => {
        if (e.key === "Space") {
            character.velocityY = -10;
        }
        //then jump

    })
    // detecting collisions

